//! A live route's datagrams once both ends of a managed pair are at `PEER_RELAY_SINCE`
//! (VOLUNTEER-RELAY.md §2.4a): each starts with a channel byte, `CHANNEL_UDP` for the route's own
//! UDP traffic and `CHANNEL_TUNNEL` for a volunteer tunnel's frame. One task per connection
//! ([`LinkDemux`]) reads every datagram and splits them: the UDP channel's to the connector's stream, tunnel frames whole to
//! `tunnels`. Each side is bounded and sheds when full, as a datagram socket does, so a reader
//! that falls behind (or a UDP channel nobody reads) never holds up the other.

use bytes::{BufMut, Bytes, BytesMut};
use citadel_io::tokio::sync::mpsc::{channel, Sender};
use citadel_io::Mutex;
use citadel_types::proto::volunteer::frame::{classify, Framed, CHANNEL_UDP};
use citadel_wire::exports::Connection;
use std::net::SocketAddr;
use std::sync::Arc;

use super::{QuicUdpRecvHalf, QuicUdpSendHalf, QuicUdpSocketConnector};

/// Where a framed route's tunnel frames go, whole, header included.
pub(crate) type TunnelFrames = Sender<Bytes>;

/// How many of the UDP channel's datagrams wait for its reader before newer ones are shed.
pub(crate) const UDP_BACKLOG: usize = 1024;

/// `payload` behind the UDP channel byte.
pub(crate) fn on_udp_channel(payload: &[u8]) -> Bytes {
    let mut out = BytesMut::with_capacity(1 + payload.len());
    out.put_u8(CHANNEL_UDP);
    out.put_slice(payload);
    out.freeze()
}

/// The one reader of a framed route's datagrams: started once per QUIC connection, it outlives
/// any one connector (a standby promoted later makes a new one), so the connection never has two
/// readers splitting its datagrams between them.
#[derive(Clone)]
pub(crate) struct LinkDemux {
    udp: Arc<Mutex<Option<Sender<BytesMut>>>>,
}

impl LinkDemux {
    /// Reads `conn`'s datagrams until it closes: tunnel frames to `tunnels`, the UDP channel's
    /// to the latest connector made from this demux.
    pub(crate) fn start(conn: &Connection, tunnels: TunnelFrames) -> Self {
        let demux = Self {
            udp: Arc::default(),
        };
        let (reader, udp) = (conn.clone(), demux.udp.clone());
        spawn!(async move {
            while let Ok(datagram) = reader.read_datagram().await {
                match classify(&datagram) {
                    Framed::Udp(payload) => {
                        if let Some(tx) = udp.lock().as_ref() {
                            drop(tx.try_send(BytesMut::from(payload)));
                        }
                    }
                    Framed::Tunnel { .. } => drop(tunnels.try_send(datagram)),
                    Framed::Malformed => {}
                }
            }
            // The connection closed: the UDP channel's stream ends, as an unframed one does.
            let _ = udp.lock().take();
        });
        demux
    }
}

impl QuicUdpSocketConnector {
    /// A connector over a framed route: its datagrams carry the channel byte, and it receives the
    /// UDP channel's datagrams from `demux`, in place of any earlier connector.
    pub(crate) fn framed(conn: Connection, local_addr: SocketAddr, demux: &LinkDemux) -> Self {
        let addr = conn.remote_address();
        let (udp_tx, mut udp_rx) = channel::<BytesMut>(UDP_BACKLOG);
        *demux.udp.lock() = Some(udp_tx);
        let receiver = Box::pin(async_stream::stream! {
            while let Some(packet) = udp_rx.recv().await {
                yield Ok((packet, addr));
            }
        });
        Self {
            sink: QuicUdpSendHalf {
                sink: conn,
                waiting: None,
                meter: None,
                framed: true,
            },
            stream: QuicUdpRecvHalf {
                receiver,
                meter: None,
            },
            local_addr,
        }
    }
}

#[cfg(test)]
#[path = "quic_framed_tests.rs"]
pub(crate) mod tests;
