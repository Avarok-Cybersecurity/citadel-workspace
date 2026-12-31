//! One frame read from a primary stream, handled: `session_inbound` runs [`handle_frame`] for
//! each, up to its concurrency limit, in a `FuturesUnordered`.
//!
//! Each frame's future is allocated and moved into that set, so its size is paid per frame. What
//! a frame needs from its session is borrowed through one [`InboundContext`] rather than captured
//! piece by piece, and `process_raw_packet` boxes its rarely taken handlers, so the future stays
//! the size of the common path (`inbound_frame_tests` bounds it).

use crate::error::NetworkError;
use crate::proto::group_lane::Turn;
use crate::proto::misc::dual_rwlock::DualRwLock;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::NodeResult;
use crate::proto::outbound_sender::{OutboundPrimaryStreamSender, UnboundedSender};
use crate::proto::packet_processor::{self, PrimaryProcessorResult};
use crate::proto::session::{CitadelSession, SessionState, FINAL_REPLY_FLUSH_GRACE};
use bytes::BytesMut;
use citadel_crypt::ratchets::Ratchet;
use std::net::SocketAddr;

/// What every frame is handled with: the session's or the direct route's, and nothing of the
/// stream a frame came on, which its handling may outlive.
pub(crate) struct InboundContext<'a, R: Ratchet, T: PlatformOps> {
    pub(crate) session: &'a CitadelSession<R, T>,
    pub(crate) session_cid: &'a DualRwLock<Option<u64>>,
    pub(crate) remote_peer: SocketAddr,
    pub(crate) local_primary_port: u16,
    pub(crate) primary_stream: &'a OutboundPrimaryStreamSender,
    pub(crate) kernel_tx: &'a UnboundedSender<NodeResult<R>>,
}

impl<'a, R: Ratchet, T: PlatformOps> InboundContext<'a, R, T> {
    /// For the frames of `session`'s own streams; `None` before it has a queue to answer on.
    pub(crate) fn of_session(session: &'a CitadelSession<R, T>) -> Option<Self> {
        Some(Self {
            session,
            session_cid: &session.session_cid,
            remote_peer: session.remote_peer,
            local_primary_port: session.local_bind_addr.port(),
            primary_stream: session.to_primary_stream.as_ref()?,
            kernel_tx: &session.kernel_tx,
        })
    }
}

/// One frame to handle, with its place among the group broadcasts, taken in arrival order.
pub(crate) struct InboundFrame {
    pub(crate) packet: BytesMut,
    /// The group lane's turn, for a group broadcast.
    pub(crate) turn: Option<Turn>,
}

pub(crate) async fn handle_frame<R: Ratchet, T: PlatformOps>(
    context: &InboundContext<'_, R, T>,
    InboundFrame { packet, turn }: InboundFrame,
) -> std::io::Result<()> {
    let session = context.session;
    let session_cid: Option<u64> = context.session_cid.get();
    let result = packet_processor::raw_primary_packet::process_raw_packet(
        session_cid,
        session,
        context.remote_peer,
        context.local_primary_port,
        packet,
        turn,
    )
    .await;

    // (Formerly slept 100ms here on a terminating result to mask a teardown↔reconnect race: a
    // peer's reconnect SYN could reach the server before the old session left its `sessions` map,
    // and the manager rejected it as "already connected". That is now fixed properly at the
    // source — the disconnect responder transitions to `Disconnecting` before replying FINAL (see
    // disconnect_packet.rs), so the reconnect deterministically takes the event-driven
    // wait-for-clean-drop path. No sleep needed.)
    evaluate_result(
        result,
        context.primary_stream,
        context.kernel_tx,
        session,
        session_cid,
    )
    .await
}

async fn evaluate_result<R: Ratchet, T: PlatformOps>(
    result: Result<PrimaryProcessorResult, NetworkError>,
    primary_stream: &OutboundPrimaryStreamSender,
    kernel_tx: &UnboundedSender<NodeResult<R>>,
    session: &CitadelSession<R, T>,
    cid_opt: Option<u64>,
) -> std::io::Result<()> {
    let mut session_closing_error: Option<String> = None;
    match result {
        Ok(PrimaryProcessorResult::ReplyToSender(packet)) => {
            CitadelSession::<R, T>::send_to_primary_stream_closure(
                primary_stream,
                kernel_tx,
                packet,
                None,
                cid_opt,
            )
            .map_err(|err| {
                std::io::Error::other(format!("Unable to ReplyToSender: {:?}", err.into_string()))
            })?;
        }

        Ok(PrimaryProcessorResult::EndSessionAndReplyToSender(packet, err)) => {
            // Set state to Disconnecting immediately so new connection attempts can wait
            session.state.set(SessionState::Disconnecting);
            session_closing_error = Some(err.to_string());
            // The reply must be on the socket before the reader ends, because ending it
            // drops the writer. Queued and left to yields and a sleep, it lost the race on
            // loaded runners and the peer saw a bare EOF instead of the refusal. The same
            // flush barrier as the disconnect responder's FINAL: acknowledged once the
            // writer has flushed, bounded for a peer that has stopped reading. This wait's
            // clock also runs while the runtime cannot run the writer, so the queue is marked
            // too: a C2S stream's end then finishes the writer on the writer's own clock.
            if let Ok(sent) = citadel_io::time::timeout(
                FINAL_REPLY_FLUSH_GRACE,
                primary_stream.send_final(packet),
            )
            .await
            {
                sent.map_err(|_| std::io::Error::other("Unable to send the final reply"))?;
            }
        }

        Err(reason) => {
            // Set state to Disconnecting immediately so new connection attempts can wait
            session.state.set(SessionState::Disconnecting);
            session_closing_error = Some(reason.to_string());
        }

        Ok(PrimaryProcessorResult::EndSession(reason)) => {
            // Set state to Disconnecting immediately so new connection attempts can wait
            session.state.set(SessionState::Disconnecting);
            session_closing_error = Some(reason.to_string());
        }

        Ok(PrimaryProcessorResult::Void) => {
            // this implies that the packet processor found no reason to return a message
        }
    }

    if let Some(err) = session_closing_error {
        log::error!(target: "citadel", "[PrimaryProcessor] session ending: {err:?} | Session end state: {:?}", session.state.get());
        Err(std::io::Error::other(err))
    } else {
        Ok(())
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "session_inbound_frame_tests.rs"]
mod inbound_frame_tests;
