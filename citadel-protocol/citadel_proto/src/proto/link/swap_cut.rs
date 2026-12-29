//! A Migrate's cutover, inside the session's run (SWAP.md §2, as built): the writer stops at a
//! frame boundary on the old path, whose count `B` it then announces first on the new path,
//! sealed; it carries on there with what was still queued. The reader reads both paths until the
//! other end's boundary (`super::merge`). Nothing is fenced: the session's counts go on across both.
//!
//! The client cuts over once its resume was answered on the new path, writing its confirmation
//! first; the server once that confirmation committed the resume (`reattach::v3::serve`).

use super::merge::{Committed, MergeLink, NewPath};
use super::reattach::v3::chain::Challenge;
use super::reattach::v3::heal::{answered_link, moves_on, SUPERSEDED};
use super::reattach::v3::swap_frame::{seal_swap, SwapBinding, SwapFrame};
use super::reattach::v3::wire::ResumeBinding;
use super::writer_task::WriterTask;
use crate::proto::link::drain::DRAIN_DEADLINE;
use crate::proto::link::journal::StreamJournal;
use crate::proto::misc;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet::HeaderObfuscator;
use crate::proto::session::CitadelSession;
use crate::proto::traffic::meter::StreamMeter;
use bytes::Bytes;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::mpsc::UnboundedSender;
use citadel_io::NetworkError;
use citadel_wire::exports::Connection;

/// A client's migrate, answered on its new path: what the running stream needs to move to it.
pub(crate) struct MigrateHandoff<T: PlatformOps> {
    pub(crate) stream: T::Stream,
    pub(crate) binding: ResumeBinding,
    /// The confirmation frame, written first on the new path; it commits the resume.
    pub(crate) confirm: Bytes,
    /// The chain link the session answers next, once the confirmation is written.
    pub(crate) next: Challenge,
    /// Answered once the server is known to have committed, or the move failed.
    pub(crate) done: Committed,
}

/// What one stream's run keeps to move its writer and reader to a new path.
pub(super) struct Paths<'s, 'w, R: Ratchet, T: PlatformOps> {
    pub(super) session: &'s CitadelSession<R, T>,
    pub(super) writer: &'s mut WriterTask<'w>,
    pub(super) obfuscator: &'s HeaderObfuscator,
    pub(super) meter: &'s StreamMeter,
    pub(super) journal: &'s mut StreamJournal,
    pub(super) to_reader: &'s UnboundedSender<NewPath<R>>,
}

/// The stream's transport-specific handles, kept by the session for the stream it runs on.
pub(super) fn adopt<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    stream: &mut T::Stream,
) {
    if let Some(quic) = T::take_p2p_connection(stream).and_then(|c| c.downcast::<Connection>().ok())
    {
        *inner_mut!(session.primary_stream_quic_conn) = Some(*quic);
    }
    *inner_mut!(session.primary_stream_datagrams) = T::session_datagrams(stream);
    misc::c2s_rearm::offer(session);
    *inner_mut!(session.ws_pinger) = T::ws_pinger(stream);
}

/// What a managed session's reader needs to merge paths; `None` for a legacy one.
pub(super) fn merge_link<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
) -> Option<MergeLink> {
    let links = session.session_manager.link_mode().managed()?.clone();
    Some(MergeLink {
        clock: links.clock().clone(),
        seal_deadline: links.policy().seal_deadline,
        drain_deadline: DRAIN_DEADLINE,
        max_bytes: links.policy().journal.max_bytes,
        ledger: session.link.ledger_handle()?,
        queue: session.to_primary_stream.clone()?,
        is_client: !session.is_server,
        arriving: session.link.migrating().clone(),
    })
}

/// The ratchet `attempt` was answered under, held since: the rekeys the session runs meanwhile
/// can drop its version from the ratchets kept in memory, so it is never looked up again.
fn held_ratchet<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    attempt: u64,
) -> Result<R, NetworkError> {
    session
        .link
        .take_migrate_ratchet(attempt)
        .ok_or_else(|| NetworkError::msg("the migrate holds no ratchet for its attempt"))
}

impl<R: Ratchet, T: PlatformOps> Paths<'_, '_, R, T> {
    /// Stops the writer at a frame boundary on the old path: the count of frames it sent there.
    async fn cut(&mut self) -> Result<u64, NetworkError> {
        let queue = self.session.to_primary_stream.as_ref();
        let queue = queue.ok_or_else(|| NetworkError::msg("the session has no outbound queue"))?;
        self.writer.cut(queue, DRAIN_DEADLINE).await;
        let ledger = self.session.link.ledger();
        Ok(ledger.map_or(0, |ledger| ledger.sent()))
    }

    /// Moves reading and writing to `stream`: `first` written ahead of everything queued, the
    /// session's swap frames sealed and opened under `ratchet` for `attempt` and `path_nonce`.
    async fn start(
        &mut self,
        mut stream: T::Stream,
        first: &[Bytes],
        ratchet: R,
        (attempt, path_nonce): (u64, [u8; 32]),
        committed: Option<Committed>,
    ) -> Result<(), NetworkError> {
        adopt(self.session, &mut stream);
        let (mut writer, reader) = misc::safe_split_stream(stream);
        let path = NewPath {
            frames: Box::pin(reader),
            ratchet,
            attempt,
            path_nonce,
            committed,
        };
        if self.to_reader.send(path).is_err() {
            return Err(NetworkError::msg("the session's reader has ended"));
        }
        let broke = |err: std::io::Error| NetworkError::generic(err.to_string());
        for frame in first {
            writer.write_raw_frame(frame.clone()).await.map_err(broke)?;
        }
        writer.flush().await.map_err(broke)?;
        // The other end has this stream's key: the old path carried it, and both paths share it.
        let mut obfuscator = self.obfuscator.clone();
        obfuscator.first_packet = None;
        let journal = self.journal.writer();
        let meter = self.meter.clone();
        self.writer
            .restart::<R, T>(writer, obfuscator, meter, journal);
        Ok(())
    }

    /// Client: the resume of `handoff` was answered; the session moves to its path.
    pub(super) async fn client_moves(
        &mut self,
        handoff: MigrateHandoff<T>,
    ) -> Result<(), NetworkError> {
        let MigrateHandoff {
            stream,
            binding: b,
            confirm,
            next,
            done,
        } = handoff;
        if done.is_closed() {
            log::info!(target: "citadel", "{}'s migrate was given up before the session moved", b.link);
            return Ok(());
        }
        // A heal the session ran meanwhile resumed over the same link: the server dropped this
        // migrate, and its value for the next link is not the one the server holds.
        if answered_link(self.session, &b).is_none() {
            log::info!(target: "citadel", "{}'s migrate was superseded before the session moved", b.link);
            let _ = done.send(Err(SUPERSEDED.into()));
            return Ok(());
        }
        let mut done = Some(done);
        let to = super::swap::stream_peer::<T>(&stream);
        let moved = self.client_moves_to(stream, &b, confirm, &mut done).await;
        if moved.is_ok() {
            self.session.link.path().ran_on(to);
            moves_on(self.session, &b, next);
            log::info!(target: "citadel", "{} migrated; its chain is at link {}", b.link, b.epoch + 1);
        }
        if let (Err(err), Some(done)) = (&moved, done) {
            let _ = done.send(Err(err.to_string()));
        }
        moved
    }

    async fn client_moves_to(
        &mut self,
        stream: T::Stream,
        b: &ResumeBinding,
        confirm: Bytes,
        done: &mut Option<Committed>,
    ) -> Result<(), NetworkError> {
        let ratchet = held_ratchet(self.session, b.attempt)?;
        let sent = self.cut().await?;
        let mine = SwapBinding {
            attempt: b.attempt,
            path_nonce: b.path_nonce,
            from_client: true,
        };
        let boundary = seal_swap(&ratchet, &mine, SwapFrame::Cutover { sent })?;
        log::info!(target: "citadel", "{} cuts over after its {sent}th frame", b.link);
        let nonce = (b.attempt, b.path_nonce);
        self.start(stream, &[confirm, boundary], ratchet, nonce, done.take())
            .await
    }

    /// Server: a Migrate committed on `stream`; the session moves to it.
    pub(super) async fn server_moves(
        &mut self,
        stream: T::Stream,
        (attempt, path_nonce): (u64, [u8; 32]),
    ) -> Result<(), NetworkError> {
        let moved = async {
            let ratchet = held_ratchet(self.session, attempt)?;
            let sent = self.cut().await?;
            let mine = SwapBinding {
                attempt,
                path_nonce,
                from_client: false,
            };
            let boundary = seal_swap(&ratchet, &mine, SwapFrame::Cutover { sent })?;
            log::info!(target: "citadel", "C2S session {:?} cuts over after its {sent}th frame", self.session.session_cid.get());
            self.start(stream, &[boundary], ratchet, (attempt, path_nonce), None)
                .await
        }
        .await;
        self.session
            .link
            .migrating()
            .store(false, std::sync::atomic::Ordering::SeqCst);
        moved
    }
}
