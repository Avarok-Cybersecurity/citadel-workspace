//! The browser's datagram channel framed for volunteer relaying, as `webrtc_framed` frames a
//! native one: once both ends of the pair are at the gate, every message carries a channel byte.
//! The link's own datagrams go up the stream without it; tunnel frames go, whole, to the pair's
//! link; anything else is dropped.

use std::rc::Rc;

use bytes::Bytes;
use citadel_io::tokio::sync::mpsc::unbounded_channel;
use citadel_types::proto::volunteer::frame::{classify, Framed};

use super::super::TunnelFrames;
use super::{DataChannelStream, WebRtcDataChannelConnector};
use crate::proto::misc::wasm_rtc_host::{RtcChannelEvent, RtcChannelSender};

impl WebRtcDataChannelConnector {
    /// This channel, framed: the link's datagrams reach the returned connector's stream and tunnel
    /// frames reach `tunnels`. The sender returned beside it is the leg tunnels ride.
    pub(crate) fn framed(self, tunnels: TunnelFrames) -> (Self, Rc<dyn RtcChannelSender>) {
        let Self {
            mut sink,
            stream,
            local_addr,
            peer_addr,
        } = self;
        let DataChannelStream {
            mut events,
            peer_addr: from,
            ended,
            _sender,
        } = stream;
        let (udp, udp_events) = unbounded_channel();
        spawn!(async move {
            while let Some(event) = events.recv().await {
                let up = match event {
                    RtcChannelEvent::Message(data) => match classify(&data) {
                        Framed::Udp(payload) => RtcChannelEvent::Message(payload.to_vec()),
                        Framed::Tunnel { .. } => {
                            let _ = tunnels.try_send(Bytes::from(data));
                            continue;
                        }
                        Framed::Malformed => continue,
                    },
                    ended => ended,
                };
                if udp.send(up).is_err() {
                    return;
                }
            }
        });
        sink.framed = true;
        let leg = sink.sender.clone();
        let stream = DataChannelStream {
            events: udp_events,
            peer_addr: from,
            ended,
            _sender,
        };
        let connector = Self {
            sink,
            stream,
            local_addr,
            peer_addr,
        };
        (connector, leg)
    }
}
