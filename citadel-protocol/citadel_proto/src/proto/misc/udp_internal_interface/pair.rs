//! A datagram pair seat: a WebTransport session to one of our relays' edges whose datagrams the
//! edge relays to the partner's seat, and only there (deploy/wt-edge `/p/<token>`). It carries a
//! peer connection's unreliable channel through our own relay, at a fixed budget of 1,200 bytes,
//! once the full-size proof (`peer::datagram_pair::probe`) has come back.
//!
//! Every ask the partner sends is answered here, for the seat's whole life, and kept from the
//! channel; answers are kept from it too. Nothing else is read: the channel's own datagrams are
//! sealed by the peers, and the edge holds none of their keys.

use super::DatagramCitadelSocket;
use crate::proto::misc::udp_internal_interface::UdpSink;
use crate::proto::peer::datagram_pair::lifetime::SeatEnded;
use crate::proto::peer::datagram_pair::probe::{
    answer, ask, classify, PairProbe, PAIR_DATAGRAM_BUDGET, PAIR_PROOF_DEADLINE,
    PAIR_PROOF_INTERVAL,
};
use bytes::{Bytes, BytesMut};
use citadel_io::time::{timeout, Instant};
use citadel_io::{error, ErrorCode, NetworkError};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use futures::{Sink, Stream};
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use wtransport::endpoint::endpoint_side::Client;
use wtransport::{Connection, Endpoint};

type Handles = Arc<(Connection, Endpoint<Client>)>;

/// One seat's session. Cloning shares the session.
#[derive(Clone)]
pub struct PairDatagrams {
    handles: Handles,
    local_addr: SocketAddr,
}

impl PairDatagrams {
    pub(crate) fn new(connection: Connection, client: Endpoint<Client>, local: SocketAddr) -> Self {
        Self {
            handles: Arc::new((connection, client)),
            local_addr: local,
        }
    }

    fn connection(&self) -> &Connection {
        &self.handles.0
    }

    /// Whether the partner answered a full-size ask within [`PAIR_PROOF_DEADLINE`], one ask every
    /// [`PAIR_PROOF_INTERVAL`]. The partner's own asks are answered meanwhile, and once this end
    /// is proven it waits, up to the same deadline, to answer one: an end that stopped listening
    /// the moment it was proven would leave its partner unproven.
    pub async fn prove(&self) -> bool {
        let nonce = citadel_io::time::SystemTime::now()
            .duration_since(citadel_io::time::UNIX_EPOCH)
            .map(|since| since.as_nanos() as u64)
            .unwrap_or_default();
        let probe = ask(nonce);
        let deadline = Instant::now() + PAIR_PROOF_DEADLINE;
        let mut next_ask = Instant::now();
        let (mut proven, mut answered) = (false, false);
        loop {
            let now = Instant::now();
            if proven && answered {
                return true;
            }
            if now >= deadline {
                return proven;
            }
            if !proven && now >= next_ask {
                if self.connection().send_datagram(&probe).is_err() {
                    return false;
                }
                next_ask = now + PAIR_PROOF_INTERVAL;
            }
            let until = if proven {
                deadline
            } else {
                next_ask.min(deadline)
            };
            let wait = until.saturating_duration_since(now);
            match timeout(wait, self.connection().receive_datagram()).await {
                Ok(Ok(datagram)) => match classify(&datagram.payload()) {
                    PairProbe::Answer(n) if n == nonce => proven = true,
                    PairProbe::Ask(n) => {
                        answered |= self.connection().send_datagram(answer(n)).is_ok();
                    }
                    PairProbe::Answer(_) | PairProbe::Channel => {}
                },
                Ok(Err(_)) => return false,
                Err(_) => {}
            }
        }
    }

    /// How the seat's session ended, once it has.
    pub async fn ended(&self) -> SeatEnded {
        match self.connection().closed().await {
            wtransport::error::ConnectionError::ApplicationClosed(close) => {
                SeatEnded::from_close_code(Some(close.code().into_inner()))
            }
            _ => SeatEnded::Other,
        }
    }

    /// Leaves the seat.
    pub fn close(&self) {
        self.connection().close(0u32.into(), b"");
    }

    fn receiver(&self) -> PairDatagramStream {
        let peer = self.connection().remote_address();
        let handles = self.handles.clone();
        let receiver = Box::pin(async_stream::try_stream! {
            loop {
                let datagram = handles.0.receive_datagram()
                    .await
                    .map_err(|err| std::io::Error::other(err.to_string()))?;
                match classify(&datagram.payload()) {
                    PairProbe::Ask(n) => { let _ = handles.0.send_datagram(answer(n)); }
                    PairProbe::Answer(_) => {}
                    // Copied: the payload is a slice of the connection's receive buffer.
                    PairProbe::Channel => yield (BytesMut::from(&datagram.payload()[..]), peer),
                }
            }
        });
        PairDatagramStream { receiver }
    }
}

impl DatagramCitadelSocket for PairDatagrams {
    type Sender = PairDatagramSink;
    type Receiver = PairDatagramStream;

    fn into_split(self) -> (Self::Sender, Self::Receiver) {
        let receiver = self.receiver();
        (PairDatagramSink { seat: self }, receiver)
    }

    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        Ok(self.local_addr)
    }

    fn peer_addr(&self) -> TargettedSocketAddr {
        TargettedSocketAddr::new_invariant(self.connection().remote_address())
    }

    /// The path's fixed budget, never the session's own limit: the partner may be a browser.
    fn max_datagram_len(&self) -> Result<usize, NetworkError> {
        Ok(PAIR_DATAGRAM_BUDGET)
    }

    /// The edge closes a seat through which nothing passed for its idle limit; the edge's
    /// relaying, not QUIC's keep-alive, is what counts.
    fn needs_manual_ka(&self) -> bool {
        true
    }
}

pub struct PairDatagramSink {
    seat: PairDatagrams,
}

type ReceiverStream =
    Pin<Box<dyn Stream<Item = Result<(BytesMut, SocketAddr), std::io::Error>> + Send + 'static>>;

pub struct PairDatagramStream {
    receiver: ReceiverStream,
}

impl Sink<Bytes> for PairDatagramSink {
    type Error = NetworkError;

    /// Never waits: a full send buffer drops its oldest datagram, as QUIC's does.
    fn poll_ready(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn start_send(self: Pin<&mut Self>, item: Bytes) -> Result<(), Self::Error> {
        if item.len() > PAIR_DATAGRAM_BUDGET {
            return Err(error!(
                ErrorCode::UdpDatagramTooLarge,
                item.len(),
                PAIR_DATAGRAM_BUDGET
            ));
        }
        self.seat
            .connection()
            .send_datagram(&item)
            .map_err(|err| NetworkError::generic(format!("datagram pair: {err}")))
    }

    fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }
}

/// The seat's buffer never waits, so nothing has to overtake in it.
impl UdpSink for PairDatagramSink {}

impl Stream for PairDatagramStream {
    type Item = Result<(BytesMut, SocketAddr), std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.receiver.as_mut().poll_next(cx)
    }
}
