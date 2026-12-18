//! The C2S stream swap: a session outlives the stream it runs on.
//!
//! [`run_links`] runs a session over one stream at a time. When the stream ends without the session
//! being ended on purpose, a managed node holds the session instead of ending it: a server waits
//! up to its `reattach_grace` for its client to reattach ([`super::reattach::serve`]), a client
//! heals the path itself ([`super::reattach::heal`]). Either way the session, its ratchet and the
//! packets queued behind the old stream carry on over the next stream. Only when no stream comes
//! does the session end, as it always did when its stream ended.

use super::journal::StreamJournal;
use super::reattach::frame::Preface;
use super::reattach::heal::client_heal;
use super::reattach::v3::zero_rtt::client_reads_answer;
pub(crate) use super::session_link::SessionLink;
use super::writer_task::WriterTask;
#[path = "swap_hold.rs"]
mod hold;
use super::session_link::Swapped;
use crate::proto::link::drain::DRAIN_DEADLINE;
use crate::proto::misc;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::outbound_sender::OutboundPrimaryStreamReceiver;
use crate::proto::packet::HeaderObfuscator;
use crate::proto::session::{CitadelSession, SessionEnd};
use crate::proto::traffic::meter::StreamMeter;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::broadcast;
use citadel_io::tokio::sync::mpsc::UnboundedReceiver;
use citadel_io::NetworkError;
use citadel_wire::exports::Connection;
use futures::StreamExt;
pub(crate) use hold::{hold_for, Hold};

/// How one stream's run ended.
enum Ended<S> {
    Deliberate(Result<(), NetworkError>),
    /// The session closed its outbound queue.
    Finished,
    Stream(Result<(), NetworkError>),
    /// A reattach took the session over from a stream the server still thought alive.
    Displaced(S, Option<Preface>),
    /// A reattached stream could not send again what the other end lacks: the session ends.
    Unresumable(NetworkError),
}

/// Runs `session` over `stream`, then over each stream that replaces it, until one ends with no
/// successor. `preface` is a first frame already read from `stream`, to be read again first.
pub(crate) async fn run_links<R: Ratchet, T: PlatformOps>(
    session: CitadelSession<R, T>,
    stream: T::Stream,
    preface: Option<Preface>,
    mut outbound: OutboundPrimaryStreamReceiver,
    meter: StreamMeter,
    mut stopper: broadcast::Receiver<()>,
) -> Result<SessionEnd, NetworkError> {
    let mut incoming = session.link.take_incoming();
    let mut next = (stream, preface);
    loop {
        let (stream, preface) = next;
        let ended = run_one(
            &session,
            stream,
            preface,
            &mut outbound,
            &meter,
            &mut stopper,
            &mut incoming,
        )
        .await;
        let res = match ended {
            Ended::Deliberate(res) => return res.map(|_| SessionEnd::Deliberate),
            Ended::Finished => return Ok(SessionEnd::Stream),
            Ended::Displaced(stream, preface) => {
                log::info!(target: "citadel", "C2S session {:?} moved to a reattached stream", session.session_cid.get());
                next = (stream, preface);
                continue;
            }
            Ended::Unresumable(err) => return Err(err),
            Ended::Stream(res) => res,
        };
        let healed = match hold_for(&session) {
            Some(Hold::Server { links, cid, token }) => {
                super::reattach::serve::server_hold(
                    &session,
                    &links,
                    cid,
                    token,
                    &mut incoming,
                    &mut stopper,
                )
                .await
            }
            Some(Hold::Client { links, cid, token }) => {
                client_heal(&session, &links, cid, token, &mut stopper)
                    .await
                    .map(|stream| (stream, None))
            }
            None => None,
        };
        match healed {
            Some(swapped) => next = swapped,
            None => return res.map(|_| SessionEnd::Stream),
        }
    }
}

async fn run_one<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    mut stream: T::Stream,
    preface: Option<Preface>,
    outbound: &mut OutboundPrimaryStreamReceiver,
    meter: &StreamMeter,
    stopper: &mut broadcast::Receiver<()>,
    incoming: &mut Option<UnboundedReceiver<Swapped<T>>>,
) -> Ended<T::Stream> {
    if let Some(quic) =
        T::take_p2p_connection(&mut stream).and_then(|c| c.downcast::<Connection>().ok())
    {
        *inner_mut!(session.primary_stream_quic_conn) = Some(*quic);
    }
    *inner_mut!(session.ws_pinger) = T::ws_pinger(&stream);
    // Until it closes, the node's stop waits on this stream (`OutboundDrain::stream`).
    let _open = session.outbound_drain.stream();
    let (writer, mut reader) = misc::safe_split_stream(stream);
    let first = match preface {
        Some(Preface::Frame(frame)) => vec![frame],
        Some(Preface::Frames(frames)) => frames,
        Some(Preface::Prefix(prefix)) => {
            reader.read_buffer_mut().extend_from_slice(&prefix);
            vec![]
        }
        None => vec![],
    };
    let reader = futures::stream::iter(first.into_iter().map(Ok)).chain(reader);
    let obfuscator = HeaderObfuscator::new(session.is_server, session.header_obfuscator_settings);
    let mut journal = match StreamJournal::start(session) {
        Ok(journal) => journal,
        Err(err) => return Ended::Unresumable(err),
    };
    // On its own task (`writer_task`); stopped, not dropped, so the queue comes back for the
    // next stream.
    let mut writer = WriterTask::spawn::<R, T>(
        outbound,
        writer,
        obfuscator.clone(),
        meter.clone(),
        journal.writer(),
    );
    // A resume sent ahead (`reattach::v3::zero_rtt`): its answer is the stream's first frame.
    let pending = session.link.pending().take();
    let (inbound, generation) = (session.clone(), journal.generation);
    let meter_in = meter.clone();
    let reader = async move {
        let mut reader = reader;
        if let Some(pending) = pending {
            client_reads_answer(&inbound, pending, &mut reader).await?;
        }
        CitadelSession::execute_inbound_stream(
            reader, inbound, None, obfuscator, meter_in, generation,
        )
        .await
    };
    citadel_io::tokio::pin!(reader);
    let repath = session.link.repath.notified();
    let displaced = async {
        match incoming.as_mut() {
            Some(incoming) => incoming.recv().await,
            None => std::future::pending().await,
        }
    };
    // Which half ended the run, not merely that one did: a refused registration and a hang-up
    // both end `Ok(())`, and only one may reach the caller as an error. Biased, writer first and
    // reader last. A writer that ends cleanly had its queue closed by the session, which has
    // nothing left to hold. Every arm but the writer's stops it before the run ends, which hands
    // the queue back.
    let ended = citadel_io::tokio::select! {
        biased;
        res = &mut writer => match res {
            // Every queued frame is out and this side has ended (FIN): read on until the peer
            // closes too, so this end is not reset with its bytes unread (see the stop below).
            Ok(()) => {
                if citadel_io::time::timeout(DRAIN_DEADLINE, &mut reader).await.is_err() {
                    log::warn!(target: "citadel", "The peer did not close within the drain's deadline");
                }
                Ended::Finished
            }
            // A peer that closed after its last send breaks the pipe for what this end writes,
            // yet what it sent is still to be read: the reader takes it before the stream goes.
            Err(err) => {
                let _ = citadel_io::time::timeout(DRAIN_DEADLINE, &mut reader).await;
                Ended::Stream(Err(err))
            }
        },
        res = stopper.recv() => {
            // Stopped on purpose: the writer stays up while the senders send what they had
            // accepted and it has flushed all of it, within the drain's deadline (`link::drain`).
            let deadline = citadel_io::time::Instant::now() + DRAIN_DEADLINE;
            let stream = session.to_primary_stream.clone();
            citadel_io::tokio::select! {
                biased;
                _ = &mut writer => {}
                _ = session.outbound_drain.flushed(stream) => {}
            }
            // Closed, not reset. A socket closed with bytes it never read is reset, and a reset
            // peer may discard what it had received but not yet read (Windows does): our last
            // frames. Stopping the writer ends our side; the reader takes what still comes until
            // the peer, having read to that end, closes too.
            writer.stop().await;
            let left = deadline.saturating_duration_since(citadel_io::time::Instant::now());
            if citadel_io::time::timeout(left, &mut reader).await.is_err() {
                log::warn!(target: "citadel", "The peer did not close within the drain's deadline");
            }
            Ended::Deliberate(res.map(|_| ()).map_err(|err| NetworkError::generic(err.to_string())))
        }
        () = repath => Ended::Stream(Err(NetworkError::msg("the path was found dead"))),
        Some((stream, preface)) = displaced => Ended::Displaced(stream, preface),
        res = &mut reader => Ended::Stream(res),
    };
    writer.stop().await;
    ended
}
