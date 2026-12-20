//! The zero-RTT redial (SWAP.md §3, `SWAP_SINCE`). The client writes its `Resume` and hands the
//! stream straight to the session: the writer sends the journal's frames after the last count the
//! server acknowledged (`resend_from`), then new data, while the reader's first frame is the
//! server's answer, which the client confirms with a raw frame among its data. The server reads
//! past its answer until that confirmation, keeping what it reads; once it commits, it drops the
//! frames it had already counted, `k − (resend_from − 1)` of them, and the session reads the rest.
//! Nothing is counted twice, and nothing is read before the commit.

use super::answer::{open_resumed, seal_confirm, ResumeAnswer};
use super::frame::{decode_answer, decode_confirm, encode_confirm};
use super::wire::ResumeBinding;
use crate::constants::{protocol_version_at_least, SWAP_SINCE};
use crate::proto::link::reattach::frame::read_frame;
use crate::proto::link::reattach::heal::{report, Failure, HealProgress};
use crate::proto::link::reattach::heal_event::{HealFailure, HealStep};
use crate::proto::link::reattach::ReattachRefusal;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_crafter::peer_cmd::C2S_IDENTITY_CID;
use crate::proto::session::CitadelSession;
use bytes::BytesMut;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::io::AsyncRead;
use citadel_io::NetworkError;
use futures::{Stream, StreamExt};

/// A resume written on the stream the session runs on next, its answer still to be read there.
pub(crate) struct PendingResume {
    pub(crate) binding: ResumeBinding,
    /// The heal that wrote it, to carry on from should the answer fail.
    pub(crate) progress: HealProgress,
}

/// A resume sent ahead whose answer failed: a refusal, unsealed, or why none was read.
pub(crate) struct Unanswered {
    pub(crate) progress: HealProgress,
    pub(crate) outcome: Result<ReattachRefusal, Failure>,
}

/// Whether a peer at `version` takes data before its answer.
pub(crate) fn zero_rtt_with(version: Option<u32>) -> bool {
    protocol_version_at_least(version, SWAP_SINCE)
}

fn failed(reason: HealFailure, why: impl Into<String>) -> Result<ReattachRefusal, Failure> {
    let err = NetworkError::msg(why.into());
    Err(Failure { reason, err })
}

/// Client: reads the answer to `pending` off `reader` within the seal deadline, confirms it
/// behind the frames already queued, and moves the chain on, reporting the heal's last step. A
/// failure ends the stream; the heal that follows carries on from it.
pub(crate) async fn client_reads_answer<R, T, S>(
    session: &CitadelSession<R, T>,
    pending: PendingResume,
    reader: &mut S,
) -> Result<(), NetworkError>
where
    R: Ratchet,
    T: PlatformOps,
    S: Stream<Item = std::io::Result<BytesMut>> + Unpin,
{
    let PendingResume { binding, progress } = pending;
    match answered(session, &binding, reader).await {
        Ok(()) => {
            let cid = binding.link.c2s().map_or(0, |key| key.cid);
            log::info!(target: "citadel", "{} resumed with its data sent ahead", binding.link);
            report(session, cid, progress.attempt, HealStep::Reattached);
            Ok(())
        }
        Err(outcome) => {
            log::warn!(target: "citadel", "{}: the resume sent ahead was not answered", binding.link);
            *session.link.unanswered() = Some(Unanswered { progress, outcome });
            Err(NetworkError::msg("the resume sent ahead was not answered"))
        }
    }
}

async fn answered<R, T, S>(
    session: &CitadelSession<R, T>,
    b: &ResumeBinding,
    reader: &mut S,
) -> Result<(), Result<ReattachRefusal, Failure>>
where
    R: Ratchet,
    T: PlatformOps,
    S: Stream<Item = std::io::Result<BytesMut>> + Unpin,
{
    let links = session
        .session_manager
        .link_mode()
        .managed()
        .cloned()
        .ok_or_else(|| failed(HealFailure::Local, "the node no longer manages links"))?;
    let deadline = links.clock().now().after(links.policy().seal_deadline);
    let frame = citadel_io::tokio::select! {
        frame = reader.next() => frame,
        () = links.clock().sleep_until(deadline) => {
            return Err(failed(HealFailure::TimedOut, "no answer within the seal deadline"));
        }
    };
    let frame = frame
        .ok_or_else(|| failed(HealFailure::Interrupted, "the path ended before its answer"))?
        .map_err(|err| failed(HealFailure::Interrupted, err.to_string()))?;
    let answer = decode_answer(&frame).map_err(|err| {
        Err(Failure {
            reason: HealFailure::Interrupted,
            err,
        })
    })?;
    let sealed = match answer {
        ResumeAnswer::Refused(reason) => return Err(Ok(reason)),
        ResumeAnswer::Resumed(sealed) => sealed,
    };
    let ratchet = inner_state!(session.state_container)
        .get_virtual_connection_crypto(C2S_IDENTITY_CID)
        .and_then(|crypto| crypto.get_ratchet(Some(b.ratchet_version)))
        .ok_or_else(|| failed(HealFailure::Local, "the resume's ratchet version is gone"))?;
    let resumed = open_resumed(&ratchet, &sealed, b).ok_or_else(|| {
        failed(
            HealFailure::AnswerInvalid,
            "the resume's answer did not open for this attempt and path",
        )
    })?;
    let local = |err: NetworkError| {
        Err(Failure {
            reason: HealFailure::Local,
            err,
        })
    };
    let next = {
        let resume = session.link.resume();
        let held = resume
            .as_ref()
            .ok_or_else(|| failed(HealFailure::Local, "the session holds no resumption"))?;
        held.link
            .next_under(b.epoch + 1, &resumed.next_r, &ratchet)
            .map_err(local)?
    };
    let confirm = seal_confirm(&ratchet, b.attempt, &resumed.confirm_nonce)
        .and_then(|sealed| encode_confirm(&sealed))
        .map_err(local)?;
    session
        .to_primary_stream
        .as_ref()
        .ok_or_else(|| failed(HealFailure::Local, "the session has no outbound queue"))?
        .send_raw_frame(confirm)
        .map_err(|err| failed(HealFailure::Local, err.to_string()))?;
    if let Some(held) = session.link.resume().as_mut() {
        held.advance(b.epoch + 1, next);
    }
    Ok(())
}

/// Server: reads past the answer until the client's confirmation, keeping every other frame, at
/// most `max_bytes` of them. Returns the sealed confirmation and the frames kept, in order.
pub(crate) async fn server_reads_confirm<S: AsyncRead + Unpin>(
    stream: &mut S,
    max_bytes: usize,
) -> Result<(Vec<u8>, Vec<BytesMut>), NetworkError> {
    let mut kept = Vec::new();
    let mut bytes = 0usize;
    loop {
        let body = read_one(stream).await?;
        if let Some(confirm) = decode_confirm(&body) {
            return Ok((confirm?, kept));
        }
        bytes += body.len();
        if bytes > max_bytes {
            return Err(NetworkError::msg(
                "more was sent ahead of the confirmation than the journal keeps",
            ));
        }
        kept.push(body);
    }
}

/// Server, once committed: drops the `known` frames it had already counted from what it kept
/// after the client's first (its header obfuscator's key frame, never counted), reading on when
/// it kept fewer. The rest is the session's to read first.
pub(crate) async fn server_skips_known<S: AsyncRead + Unpin>(
    stream: &mut S,
    mut kept: Vec<BytesMut>,
    known: u64,
) -> Result<Vec<BytesMut>, NetworkError> {
    if kept.is_empty() {
        kept.push(read_one(stream).await?);
    }
    let mut known = usize::try_from(known).map_err(|_| NetworkError::msg("count too large"))?;
    let from_kept = known.min(kept.len() - 1);
    let _ = kept.drain(1..1 + from_kept);
    known -= from_kept;
    while known > 0 {
        let _ = read_one(stream).await?;
        known -= 1;
    }
    Ok(kept)
}

async fn read_one<S: AsyncRead + Unpin>(stream: &mut S) -> Result<BytesMut, NetworkError> {
    read_frame(stream, MAX_FRAME)
        .await
        .map_err(|err| NetworkError::generic(err.to_string()))
}

const MAX_FRAME: usize = crate::proto::misc::primary_frame::MAX_PRIMARY_FRAME_LEN;
