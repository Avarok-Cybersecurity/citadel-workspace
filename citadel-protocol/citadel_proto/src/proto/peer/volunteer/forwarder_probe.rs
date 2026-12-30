//! A browser's volunteer forwarder, driven from outside for tests: a real hub, with each peer
//! joined as a managed pair is, by the production serve loop over a real WebRTC datagram channel
//! framed as a proven route's is. Only the control stream is the test's: the caller plays each
//! peer's side of it with real control messages, and its own end of every channel carries the
//! tunnel frames. Compiled only for `localhost-testing` on wasm; it never ships.

use std::net::SocketAddr;
use std::sync::Arc;

use citadel_io::tokio::sync::{mpsc, Mutex};
use citadel_link::Fut;
use citadel_types::proto::volunteer::{
    NodeSettings, PeerRelayUse, RelayScope, VolunteerControl, VolunteerRelayConfig,
};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use embedded_semver::Semver;

use super::driver::VolunteerReport;
use super::hubs::{VolunteerHub, VolunteerHubs};
use super::link::VolunteerLink;
use super::pair::serve_over;
use super::pair_control::PairControl;
use super::wire;
use crate::constants::PEER_RELAY_SINCE;
use crate::proto::misc::udp_internal_interface::{UdpSplittableTypes, WebRtcDataChannelConnector};
use crate::proto::misc::wasm_rtc_host::RtcChannel;
use crate::proto::peer::p2p_path::{P2pPathCell, P2pRoute};
use crate::proto::peer::webrtc_path::volunteer_leg::leg_for_route;

/// What the shipped-artifact check looks for: present in every build that holds this module.
const MARKER: &str = "citadel-test-surface:volunteer-forwarder";

/// A volunteer's hub, its settings the conservative defaults.
pub struct ForwarderProbe {
    hub: Arc<VolunteerHub>,
    reports: mpsc::UnboundedReceiver<VolunteerReport>,
}

impl ForwarderProbe {
    pub fn start(cid: u64) -> Self {
        let hubs = VolunteerHubs::default();
        let (tx, reports) = mpsc::unbounded_channel();
        let settings = NodeSettings {
            volunteer: VolunteerRelayConfig::CONSERVATIVE,
            use_policy: PeerRelayUse::Volunteers(RelayScope::SameWorkspace),
            relay_only: false,
        };
        hubs.set(cid, settings, None, Box::new(move |r| drop(tx.send(r))));
        let hub = hubs.subscribe(cid).borrow().clone().expect(MARKER);
        Self { hub, reports }
    }

    /// Joins `peer`, at the relaying gate over a direct route whose datagrams `channel` carries.
    pub fn join(&self, peer: u64, channel: RtcChannel) -> ProbePeer {
        let none = SocketAddr::from(([0, 0, 0, 0], 0));
        let rtc = WebRtcDataChannelConnector::new(
            channel,
            none,
            TargettedSocketAddr::new_invariant(none),
        );
        let cell = P2pPathCell::server_relayed();
        cell.set_carried(P2pRoute::Direct, true, Default::default());
        let (link, ends) = VolunteerLink::new();
        let datagrams = leg_for_route(Some(link), &cell, true, 1, UdpSplittableTypes::WebRtc(rtc));
        let (to_hub, from_peer) = mpsc::unbounded_channel();
        let (to_peer, from_hub) = mpsc::unbounded_channel();
        let control = ChannelControl {
            to_peer,
            from_peer: Mutex::new(from_peer),
        };
        let (hub, served) = (self.hub.clone(), cell.clone());
        spawn!(async move { serve_over(&control, hub, peer, gate(), served, ends).await });
        ProbePeer {
            to_hub,
            from_hub,
            cell,
            _datagrams: datagrams,
        }
    }

    pub async fn next_report(&mut self) -> VolunteerReport {
        self.reports.recv().await.expect(MARKER)
    }
}

/// The test's side of one peer's control stream with the hub.
pub struct ProbePeer {
    to_hub: mpsc::UnboundedSender<Vec<u8>>,
    from_hub: mpsc::UnboundedReceiver<Vec<u8>>,
    cell: P2pPathCell,
    _datagrams: UdpSplittableTypes,
}

impl ProbePeer {
    pub fn send(&self, msg: VolunteerControl) {
        let _ = self.to_hub.send(wire::encode(msg));
    }

    /// The hub's next message to this peer; `None` once the pair has ended.
    pub async fn recv(&mut self) -> Option<VolunteerControl> {
        loop {
            let frame = self.from_hub.recv().await?;
            if let Some(msg) = wire::decode(&frame) {
                return Some(msg);
            }
        }
    }
}

impl Drop for ProbePeer {
    fn drop(&mut self) {
        self.cell.close();
    }
}

struct ChannelControl {
    to_peer: mpsc::UnboundedSender<Vec<u8>>,
    from_peer: Mutex<mpsc::UnboundedReceiver<Vec<u8>>>,
}

impl PairControl for ChannelControl {
    fn send<'a>(&'a self, frame: &'a [u8]) -> Fut<'a, bool> {
        Box::pin(async move { self.to_peer.send(frame.to_vec()).is_ok() })
    }

    fn recv(&self) -> Fut<'_, Option<Vec<u8>>> {
        Box::pin(async move { self.from_peer.lock().await.recv().await })
    }
}

fn gate() -> Option<u32> {
    let (major, minor, patch) = PEER_RELAY_SINCE;
    Semver::new(major as usize, minor as usize, patch as usize)
        .to_u32()
        .ok()
}
