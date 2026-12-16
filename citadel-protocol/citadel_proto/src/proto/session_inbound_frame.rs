//! One frame read from a primary stream, handled: `CitadelSession::execute_inbound_stream` runs
//! [`handle_frame`] for each as the reader yields it, and only a frame whose handler awaits becomes
//! a future, [`finish_frame`], run up to its concurrency limit in a `FuturesUnordered`.
//!
//! Most frames (group packets above all) never await. Each used to be a future anyway, allocated
//! and moved into that set, so its size and its allocation were paid per message; now such a frame
//! costs no future at all. What a frame needs from its stream is borrowed through one
//! [`InboundContext`], and the awaiting handlers are boxed, so [`finish_frame`] stays small too
//! (`inbound_frame_tests` bounds it).

use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::error::NetworkError;
use crate::proto::group_lane::Turn;
use crate::proto::misc::dual_rwlock::DualRwLock;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::NodeResult;
use crate::proto::outbound_sender::{OutboundPrimaryStreamSender, UnboundedSender};
use crate::proto::packet_processor::raw_primary_awaiting::{process_awaiting, AwaitingPacket};
use crate::proto::packet_processor::raw_primary_packet::{route_raw_packet, Routed};
use crate::proto::packet_processor::PrimaryProcessorResult;
use crate::proto::session::{CitadelSession, SessionState, FINAL_REPLY_FLUSH_GRACE};
use crate::proto::traffic::meter::StreamMeter;
use bytes::BytesMut;
use citadel_crypt::ratchets::Ratchet;
use std::net::SocketAddr;

/// What every frame of one stream is handled with, borrowed for the stream's life.
pub(crate) struct InboundContext<'a, R: Ratchet, T: PlatformOps> {
    pub(crate) session: &'a CitadelSession<R, T>,
    pub(crate) meter: &'a StreamMeter,
    pub(crate) session_cid: &'a DualRwLock<Option<u64>>,
    pub(crate) remote_peer: SocketAddr,
    pub(crate) local_primary_port: u16,
    pub(crate) primary_stream: &'a OutboundPrimaryStreamSender,
    pub(crate) kernel_tx: &'a UnboundedSender<NodeResult<R>>,
    pub(crate) is_server: bool,
}

/// One frame, with what was decided about it in arrival order, as the reader yielded it.
pub(crate) struct InboundFrame {
    pub(crate) packet: BytesMut,
    /// Whether the header deobfuscated to a packet worth handling.
    pub(crate) deobfuscated: Result<bool, NetworkError>,
    /// Read after a reattach fenced this stream: neither counted nor handled.
    pub(crate) fenced: bool,
    /// The C2S journal's acknowledgement this frame makes due.
    pub(crate) ack: Option<u64>,
    /// The group lane's turn, for a group broadcast.
    pub(crate) turn: Option<Turn>,
}

/// What handling a frame came to.
pub(crate) enum Handled {
    /// Finished without awaiting.
    Done(std::io::Result<()>),
    /// The rest awaits: run it with [`finish_frame`].
    Pending(PendingFrame),
}

/// The part of a frame's handling that awaits.
pub(crate) enum PendingFrame {
    /// A handler that awaits, and what its result is evaluated with.
    Handler {
        awaiting: AwaitingPacket,
        session_cid: Option<u64>,
    },
    /// A reply that must be flushed before the session ends, and why it ends.
    FinalReply { packet: BytesMut, reason: String },
}

pub(crate) fn handle_frame<R: Ratchet, T: PlatformOps>(
    context: &InboundContext<'_, R, T>,
    frame: InboundFrame,
) -> Handled {
    let InboundFrame {
        packet,
        deobfuscated,
        fenced,
        ack,
        turn,
    } = frame;
    let session = context.session;
    if fenced {
        return Handled::Done(Ok(()));
    }
    if let Some(received) = ack {
        crate::proto::link::journal::ack::send(session, received);
    }
    log::trace!(
        "RECV Raw packet (header only | is_server: {}): {:?} | Len: {}",
        context.is_server,
        &packet.as_ref()[..HDP_HEADER_BYTE_LEN.min(packet.len())],
        packet.len()
    );
    match deobfuscated {
        Ok(true) => {}
        Ok(false) => return Handled::Done(Ok(())),
        Err(err) => return Handled::Done(Err(std::io::Error::other(err.into_string()))),
    }
    context.meter.received(&packet);

    let session_cid: Option<u64> = context.session_cid.get();
    match route_raw_packet(
        session_cid,
        session,
        context.remote_peer,
        context.local_primary_port,
        packet,
        turn,
    ) {
        Routed::Done(result) => match evaluate_result(result, context, session_cid) {
            Evaluated::Done(done) => Handled::Done(done),
            Evaluated::FinalReply { packet, reason } => {
                Handled::Pending(PendingFrame::FinalReply { packet, reason })
            }
        },
        Routed::Awaiting(awaiting) => Handled::Pending(PendingFrame::Handler {
            awaiting,
            session_cid,
        }),
    }
}

/// Runs the part of a frame's handling that awaits ([`Handled::Pending`]).
pub(crate) async fn finish_frame<R: Ratchet, T: PlatformOps>(
    context: &InboundContext<'_, R, T>,
    pending: PendingFrame,
) -> std::io::Result<()> {
    let (packet, reason) = match pending {
        PendingFrame::Handler {
            awaiting,
            session_cid,
        } => {
            let result = Box::pin(process_awaiting(context.session, awaiting)).await;
            match evaluate_result(result, context, session_cid) {
                Evaluated::Done(done) => return done,
                Evaluated::FinalReply { packet, reason } => (packet, reason),
            }
        }
        PendingFrame::FinalReply { packet, reason } => (packet, reason),
    };
    // The reply must be on the socket before the reader ends, because ending it drops the
    // writer. Queued and left to yields and a sleep, it lost the race on loaded runners and the
    // peer saw a bare EOF instead of the refusal. The same flush barrier as the disconnect
    // responder's FINAL: acknowledged once the writer has flushed, bounded for a peer that has
    // stopped reading.
    if let Ok(sent) = citadel_io::time::timeout(
        FINAL_REPLY_FLUSH_GRACE,
        context.primary_stream.send_and_flush(packet),
    )
    .await
    {
        sent.map_err(|_| std::io::Error::other("Unable to send the final reply"))?;
    }
    Err(session_closing(context.session, reason))
}

/// A handler's result, acted on: all of it but a final reply needs no awaiting.
enum Evaluated {
    Done(std::io::Result<()>),
    FinalReply { packet: BytesMut, reason: String },
}

// (Formerly slept 100ms after a terminating result to mask a teardown↔reconnect race: a peer's
// reconnect SYN could reach the server before the old session left its `sessions` map, and the
// manager rejected it as "already connected". That is now fixed properly at the source — the
// disconnect responder transitions to `Disconnecting` before replying FINAL (see
// disconnect_packet.rs), so the reconnect deterministically takes the event-driven
// wait-for-clean-drop path. No sleep needed.)
fn evaluate_result<R: Ratchet, T: PlatformOps>(
    result: Result<PrimaryProcessorResult, NetworkError>,
    context: &InboundContext<'_, R, T>,
    cid_opt: Option<u64>,
) -> Evaluated {
    let session = context.session;
    let reason = match result {
        Ok(PrimaryProcessorResult::Void) => return Evaluated::Done(Ok(())),
        Ok(PrimaryProcessorResult::ReplyToSender(packet)) => {
            return Evaluated::Done(
                CitadelSession::<R, T>::send_to_primary_stream_closure(
                    context.primary_stream,
                    context.kernel_tx,
                    packet,
                    None,
                    cid_opt,
                )
                .map_err(|err| {
                    std::io::Error::other(format!(
                        "Unable to ReplyToSender: {:?}",
                        err.into_string()
                    ))
                }),
            );
        }
        Ok(PrimaryProcessorResult::EndSessionAndReplyToSender(packet, err)) => {
            // Set state to Disconnecting immediately so new connection attempts can wait
            session.state.set(SessionState::Disconnecting);
            return Evaluated::FinalReply {
                packet,
                reason: err.to_string(),
            };
        }
        Err(reason) => reason.to_string(),
        Ok(PrimaryProcessorResult::EndSession(reason)) => reason.to_string(),
    };
    // Set state to Disconnecting immediately so new connection attempts can wait
    session.state.set(SessionState::Disconnecting);
    Evaluated::Done(Err(session_closing(session, reason)))
}

fn session_closing<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    err: String,
) -> std::io::Error {
    log::error!(target: "citadel", "[PrimaryProcessor] session ending: {err:?} | Session end state: {:?}", session.state.get());
    std::io::Error::other(err)
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "session_inbound_frame_tests.rs"]
mod inbound_frame_tests;
