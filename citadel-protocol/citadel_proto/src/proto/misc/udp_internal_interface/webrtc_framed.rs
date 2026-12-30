//! A WebRTC route's datagrams once both ends of a managed pair are at `PEER_RELAY_SINCE`
//! (VOLUNTEER-RELAY.md §2.4a), framed exactly as a QUIC route's are (`quic_framed`): each starts
//! with a channel byte, `CHANNEL_UDP` for the route's own UDP traffic and `CHANNEL_TUNNEL` for a
//! volunteer tunnel's frame. One task reads the channel and splits them: the UDP channel's to the
//! datagram stream, tunnel frames whole to `tunnels`. Both sides shed when full. Below the gate
//! the channel is never framed, so its bytes are what they always were.

use bytes::Bytes;
use citadel_io::tokio::sync::mpsc;
use citadel_types::proto::volunteer::frame::{classify, Framed};
use citadel_wire::udp_traversal::webrtc::RtcChannel;

use super::quic::UDP_BACKLOG;
use super::webrtc::RtcDatagrams;
use super::TunnelFrames;

impl RtcDatagrams {
    /// These datagrams, framed: the UDP channel's go to the returned socket's stream and tunnel
    /// frames to `tunnels`. The sender returned beside it is the leg tunnels ride.
    pub(crate) fn framed(self, tunnels: TunnelFrames) -> (Self, mpsc::Sender<Vec<u8>>) {
        let RtcChannel {
            sender,
            paced,
            mut messages,
        } = self.channel;
        let (udp, udp_rx) = mpsc::channel::<Vec<u8>>(UDP_BACKLOG);
        spawn!(async move {
            while let Some(datagram) = messages.recv().await {
                match classify(&datagram) {
                    Framed::Udp(payload) => drop(udp.try_send(payload.to_vec())),
                    Framed::Tunnel { .. } => drop(tunnels.try_send(Bytes::from(datagram))),
                    Framed::Malformed => {}
                }
            }
        });
        let leg = sender.clone();
        let socket = Self {
            channel: RtcChannel {
                sender,
                paced,
                messages: udp_rx,
            },
            framed: true,
        };
        (socket, leg)
    }
}

#[cfg(test)]
#[path = "webrtc_framed_tests.rs"]
mod tests;
