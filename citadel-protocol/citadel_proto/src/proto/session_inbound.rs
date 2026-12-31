//! What a session has read and not finished handling.
//!
//! A frame is handled once and to its end: once the journal counted it, the other end never sends
//! it again (`link::journal`). So the handlers in flight belong to a [`Handling`] that outlives
//! the stream they were read from: a C2S session has one for all its streams (`link::swap`), a
//! direct route to a peer, which counts nothing, one that ends with it. A stream's reader reads,
//! counts, takes the group lane's turn and hands over. Dropping the `Handling`, as the session
//! ends, ends its handlers.

use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::error::NetworkError;
use crate::proto::group_lane::{is_group_broadcast, GroupLane};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet::HeaderObfuscator;
use crate::proto::packet_processor::disconnect_packet::SUCCESS_DISCONNECT;
use crate::proto::session::CitadelSession;
use crate::proto::session_inbound_frame::InboundFrame;
use crate::proto::traffic::meter::StreamMeter;
use bytes::BytesMut;
use citadel_crypt::ratchets::Ratchet;
use futures::stream::FuturesUnordered;
use futures::{Stream, StreamExt};
use std::future::Future;
use std::io;
use std::task::Poll;

/// How long handlers already running may finish once their stream has ended, before the reader
/// ends too. They were answering a peer that has gone; the grace lets a final packet's processing
/// (a disconnect, a last request) complete while the writer still runs.
const STREAM_END_GRACE: std::time::Duration = std::time::Duration::from_secs(2);

/// The most frames handled at once, whichever streams they came on. The reader stops at it, so a
/// saturated inbound stream cannot keep the task from everything else it runs. 64 (2x the
/// outbound flush burst) keeps inbound parallelism while bounding that. (Tunable: sweep on the
/// bidirectional macro bench.)
const INBOUND_CONCURRENCY_LIMIT: usize = 64;

/// The frames being handled, each by the future `handle` makes of it.
pub(crate) struct Handling<H, F> {
    handle: H,
    running: FuturesUnordered<F>,
    /// Group messages are handled in arrival order; everything else concurrently.
    group_lane: GroupLane,
}

impl<H, F> Handling<H, F>
where
    H: Fn(InboundFrame) -> F,
    F: Future<Output = io::Result<()>>,
{
    pub(crate) fn new(handle: H) -> Self {
        Self {
            handle,
            running: FuturesUnordered::new(),
            group_lane: GroupLane::default(),
        }
    }

    /// The turn is taken here, as the reader yields the packet, not in the handler, whose first
    /// poll may come after a later packet's.
    fn hand_over(&self, packet: BytesMut) {
        let turn = is_group_broadcast(&packet).then(|| self.group_lane.take());
        self.running
            .push((self.handle)(InboundFrame { packet, turn }));
    }

    /// Reads `frames` to their end, handing over each that `accepts` takes, beside what is being
    /// handled already. Ends at the first error, of the stream or of a handler.
    async fn read<Rd>(
        &mut self,
        frames: &mut Rd,
        mut accepts: impl FnMut(&mut BytesMut) -> io::Result<bool>,
    ) -> io::Result<()>
    where
        Rd: Stream<Item = io::Result<BytesMut>> + Unpin,
    {
        std::future::poll_fn(|cx| loop {
            let mut progressed = false;
            if self.running.len() < INBOUND_CONCURRENCY_LIMIT {
                match frames.poll_next_unpin(cx) {
                    Poll::Ready(Some(Ok(mut packet))) => {
                        progressed = true;
                        match accepts(&mut packet) {
                            Ok(true) => self.hand_over(packet),
                            Ok(false) => {}
                            Err(err) => return Poll::Ready(Err(err)),
                        }
                    }
                    Poll::Ready(Some(Err(err))) => return Poll::Ready(Err(err)),
                    Poll::Ready(None) => return Poll::Ready(Ok(())),
                    Poll::Pending => {}
                }
            }
            match self.running.poll_next_unpin(cx) {
                Poll::Ready(Some(Ok(()))) => progressed = true,
                Poll::Ready(Some(Err(err))) => return Poll::Ready(Err(err)),
                Poll::Ready(None) | Poll::Pending => {}
            }
            if !progressed {
                return Poll::Pending;
            }
        })
        .await
    }

    /// Resolves once every handler has finished, or with the first error of one.
    async fn finish(&mut self) -> io::Result<()> {
        while let Some(handled) = self.running.next().await {
            handled?;
        }
        Ok(())
    }

    /// Runs `other` with the handlers beside it, unless one of them fails first.
    pub(crate) async fn beside<O>(&mut self, other: impl Future<Output = O>) -> io::Result<O> {
        let failed = async {
            match self.finish().await {
                Ok(()) => std::future::pending().await,
                Err(err) => err,
            }
        };
        citadel_io::tokio::select! {
            out = other => Ok(out),
            err = failed => Err(err),
        }
    }
}

/// One stream of a session, as its reader needs it.
pub(crate) struct InboundStream<Rd> {
    pub(crate) frames: Rd,
    pub(crate) obfuscator: HeaderObfuscator,
    pub(crate) meter: StreamMeter,
    /// The journal's generation the stream's frames are counted in; `None` counts none.
    pub(crate) generation: Option<u64>,
    /// The peer at the other end of a direct route; `None` for the server's stream.
    pub(crate) peer_cid: Option<u64>,
}

/// Reads `stream` to its end, handing its frames to `handling`. What is still being handled after
/// [`STREAM_END_GRACE`] is left there.
pub(crate) async fn read_stream<R: Ratchet, T: PlatformOps, Rd, H, F>(
    session: &CitadelSession<R, T>,
    stream: InboundStream<Rd>,
    handling: &mut Handling<H, F>,
) -> Result<(), NetworkError>
where
    Rd: Stream<Item = io::Result<BytesMut>> + Unpin,
    H: Fn(InboundFrame) -> F,
    F: Future<Output = io::Result<()>>,
{
    let InboundStream {
        mut frames,
        obfuscator,
        meter,
        generation,
        peer_cid,
    } = stream;
    // Runs in arrival order. A frame it takes is counted, and handed over right after.
    let accepts = |packet: &mut BytesMut| {
        let is_packet = obfuscator
            .on_packet_received(packet)
            .map_err(|err| io::Error::other(err.into_string()))?;
        if !is_packet {
            return Ok(false);
        }
        if let (Some(generation), Some(ledger)) = (generation, session.link.ledger()) {
            // Read after a reattach fenced this stream: neither counted nor handled.
            let Some(counted) = ledger.count(generation) else {
                return Ok(false);
            };
            if let Some(received) = counted.ack {
                crate::proto::link::journal::ack::send(session, received);
            }
        }
        log::trace!(
            "RECV Raw packet (header only | is_server: {}): {:?} | Len: {}",
            session.is_server,
            &packet[..HDP_HEADER_BYTE_LEN.min(packet.len())],
            packet.len()
        );
        meter.received(packet);
        Ok(true)
    };
    let ended = match handling.read(&mut frames, accepts).await {
        Ok(()) => match citadel_io::time::timeout(STREAM_END_GRACE, handling.finish()).await {
            Ok(finished) => finished,
            Err(_) => {
                log::warn!(target: "citadel", "[DC_SIGNAL:inbound] stream ended; handlers still in flight after {STREAM_END_GRACE:?} | is_server: {}", session.is_server);
                Ok(())
            }
        },
        Err(err) => Err(err),
    };
    ended.or_else(|err| stream_error(session, err, peer_cid))
}

/// What an error of a stream, or of the handling of a packet read from one, ends with.
pub(crate) fn stream_error<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    err: io::Error,
    peer_cid: Option<u64>,
) -> Result<(), NetworkError> {
    if let Some(error) = err.raw_os_error() {
        log::error!(target: "citadel", "primary port reader error {error}: {err}. is server: {}. P2P: {}", session.is_server, peer_cid.is_some());
    }
    let err_string = err.to_string();
    if err_string.contains(SUCCESS_DISCONNECT) {
        return Ok(());
    }
    if let Some(peer_cid) = peer_cid {
        // Only the end of a DIRECT route: whether the connection ends with it is
        // decided by p2p_conn_handler once this reader returns. A live connection
        // falls back to the server relay and carries on; one that really ends is
        // reported to the kernel when its vconn drops (the disconnect notifier).
        // Reporting a Disconnect here told the application a connection had ended
        // that was still up, and an application that believes it tears down what
        // was still working -- the channel, the call -- and redials. It also used
        // up the tracker's one report, silencing the real end that might follow.
        log::trace!(target: "citadel", "Direct route to peer {peer_cid} ended: {err_string}");
    } else {
        // C2S disconnect — route through tracker-gated path only.
        // send_session_dc_signal checks try_c2s_disconnect() and includes
        // a proper DisconnectToken, preventing duplicate signals.
        //
        // `None` for the same reason as `execute`'s error arm: an I/O error
        // between `disconnect()` sending STAGE0 and FINAL being read (on
        // Windows, the server's close after FINAL arrives as os error 10053)
        // must resolve the caller's pending ticket, not the kernel's.
        log::warn!(target: "citadel", "[DC_SIGNAL:handle_session_terminating_error] C2S terminating | session_cid: {} | reason: {} | strong_count: {} | is_provisional: {}",
            session.session_cid.get().unwrap_or_default(), err_string.as_str(), session.strong_count(), session.is_provisional());
        // A session held for a new stream has not ended: if no stream comes, its end
        // is reported then (`execute`).
        if crate::proto::link::swap::hold_for(session).is_none() {
            session.send_session_dc_signal(None, false, err_string.as_str(), None);
        }
    }
    Err(NetworkError::generic(err_string))
}
