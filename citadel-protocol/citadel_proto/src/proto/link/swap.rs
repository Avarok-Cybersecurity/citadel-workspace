//! The C2S stream swap: a session outlives the stream it runs on.
//!
//! [`run_links`] runs a session over one stream at a time. When the stream ends without the session
//! being ended on purpose, a managed node holds the session instead of ending it: a server waits
//! up to its `reattach_grace` for its client to reattach ([`super::reattach::serve`]), a client
//! heals the path itself ([`super::reattach::heal`]). Either way the session, its ratchet and the
//! packets queued behind the old stream carry on over the next stream. Only when no stream comes
//! does the session end, as it always did when its stream ended.
//!
//! So do the packets it is still handling: the count a reattach reports covers them, so nothing
//! sends them again, and they are handled to their end between the streams and over the next
//! ([`Handling`]).

use super::reattach::frame::Preface;
use super::reattach::heal::client_heal;
pub(crate) use super::session_link::SessionLink;
use super::writer_task::WriterTask;
#[path = "swap_hold.rs"]
mod hold;
use super::swap_run::{run_one, Arrivals};
use crate::proto::link::drain::DRAIN_DEADLINE;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::outbound_sender::OutboundPrimaryStreamReceiver;
use crate::proto::session::{CitadelSession, SessionEnd};
use crate::proto::session_inbound::{stream_error, Handling};
use crate::proto::session_inbound_frame::{handle_frame, InboundContext};
use crate::proto::traffic::meter::StreamMeter;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::broadcast;
use citadel_io::NetworkError;
pub(super) use hold::client_leaves;
pub(crate) use hold::{heals_itself, hold_for, Hold};

/// How one stream's run ended.
pub(super) enum Ended<S> {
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
    let mut handoffs = session.link.take_handoffs();
    let mut next = (stream, preface);
    let context = InboundContext::of_session(&session)
        .ok_or_else(|| NetworkError::msg("the session has no outbound queue"))?;
    let mut handling = Handling::new(|frame| handle_frame(&context, frame));
    loop {
        let (stream, preface) = next;
        session.link.path().ran_on(stream_peer::<T>(&stream));
        let arrivals = Arrivals {
            incoming: &mut incoming,
            handoffs: &mut handoffs,
        };
        session.link.reach.carried();
        let ended = run_one(
            &session,
            &mut handling,
            stream,
            preface,
            &mut outbound,
            &meter,
            &mut stopper,
            arrivals,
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
        session.link.reach.dropped();
        let hold = async {
            match hold_for(&session) {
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
            }
        };
        let healed = match handling.beside(hold).await {
            Ok(healed) => healed,
            Err(err) => return stream_error(&session, err, None).map(|_| SessionEnd::Stream),
        };
        match healed {
            Some(swapped) => next = swapped,
            None => return res.map(|_| SessionEnd::Stream),
        }
    }
}

/// Where `stream` runs to, when its transport can say.
pub(super) fn stream_peer<T: PlatformOps>(stream: &T::Stream) -> Option<std::net::SocketAddr> {
    T::peer_addr(stream)
        .ok()
        .map(|addr| T::to_socket_addr(&addr))
}

/// Stopped on purpose: the writer stays up while the senders send what they had accepted and it
/// has flushed all of it, within the drain's deadline (`link::drain`). Then closed, not reset. A
/// socket closed with bytes it never read is reset, and a reset peer may discard what it had
/// received but not yet read (Windows does): our last frames. Stopping the writer ends our side;
/// the reader takes what still comes until the peer, having read to that end, closes too.
pub(super) async fn stopped<R: Ratchet, T: PlatformOps, F>(
    session: &CitadelSession<R, T>,
    writer: &mut WriterTask<'_>,
    reader: &mut std::pin::Pin<&mut F>,
) where
    F: std::future::Future,
{
    let deadline = citadel_io::time::Instant::now() + DRAIN_DEADLINE;
    let stream = session.to_primary_stream.clone();
    citadel_io::tokio::select! {
        biased;
        _ = &mut *writer => {}
        _ = session.outbound_drain.flushed(stream) => {}
    }
    writer.stop().await;
    let left = deadline.saturating_duration_since(citadel_io::time::Instant::now());
    if citadel_io::time::timeout(left, reader).await.is_err() {
        log::warn!(target: "citadel", "The peer did not close within the drain's deadline");
    }
}
