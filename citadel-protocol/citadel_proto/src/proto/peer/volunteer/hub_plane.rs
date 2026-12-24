//! A hub's data plane: the session's legs (its pairs' live routes), the tunnels it forwards
//! (`ForwardingPlane`, inside the node), and, on a native node, the tunnels it is an end of. A
//! browser node only forwards: its endpoints would need a QUIC endpoint over a tunnel, which it
//! has none of, so it never takes the requester's or the target's part (`hubs::forwarder_only`). A tunnel frame from a
//! peer goes to the end this node holds as `(peer, tid)` if it holds one, else to the plane,
//! which forwards it or drops it. The two can never name the same `(peer, tid)`: an endpoint's
//! end is reserved in the table first, and refused if the table already forwards on it.

use std::collections::HashMap;
use std::sync::Arc;

use bytes::{Bytes, BytesMut};
use citadel_io::time::Instant;
#[cfg(not(target_family = "wasm"))]
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use citadel_io::Mutex;
#[cfg(not(target_family = "wasm"))]
use citadel_types::proto::volunteer::frame::TUNNEL_HEADER_LEN;
use citadel_types::proto::volunteer::frame::{classify, Framed};
use citadel_types::proto::volunteer::TunnelEnd;
use citadel_types::proto::volunteer::{
    forwarders_to_try, relay_fault, AvoidedVolunteers, Leg, PeerRelayUse, PlaneOutcome,
    VolunteerNode,
};
use citadel_types::proto::{PathClasses, PathMeasurement};
#[cfg(not(target_family = "wasm"))]
use citadel_wire::udp_traversal::peer_relay::{PeerRelaySocket, TunnelOutlet};

use super::super::driver::DriverInput;
use super::{HubLeg, VolunteerHub};

/// A link a tunnel can ride: forwarded frames leave on it, and an endpoint's socket sends on it.
#[cfg(not(target_family = "wasm"))]
pub(crate) trait LinkLeg: Leg + TunnelOutlet + Send + Sync + 'static {}
#[cfg(not(target_family = "wasm"))]
impl<T: Leg + TunnelOutlet + Send + Sync + 'static> LinkLeg for T {}
/// A link a tunnel can ride: forwarded frames leave on it.
#[cfg(target_family = "wasm")]
pub(crate) trait LinkLeg: Leg + Send + Sync + 'static {}
#[cfg(target_family = "wasm")]
impl<T: Leg + Send + Sync + 'static> LinkLeg for T {}

pub(crate) type SharedLeg = Arc<dyn LinkLeg>;

type Legs = Arc<Mutex<HashMap<u64, SharedLeg>>>;

pub(super) struct DataPlane {
    node: Arc<Mutex<VolunteerNode<HubLeg>>>,
    legs: Legs,
    #[cfg(not(target_family = "wasm"))]
    endpoints: Mutex<HashMap<TunnelEnd, UnboundedSender<Bytes>>>,
    epoch: Instant,
}

impl DataPlane {
    pub(super) fn new(node: Arc<Mutex<VolunteerNode<HubLeg>>>, epoch: Instant) -> Self {
        Self {
            node,
            legs: Arc::default(),
            #[cfg(not(target_family = "wasm"))]
            endpoints: Mutex::default(),
            epoch,
        }
    }
}

impl DataPlane {
    /// `end` is no longer this node's: its socket reads the tunnel closed, so the route over it
    /// ends now, and the end is free again.
    pub(super) fn release_end(&self, end: TunnelEnd) {
        #[cfg(not(target_family = "wasm"))]
        let _ = self.endpoints.lock().remove(&end);
        self.node.lock().plane_mut().table_mut().release(end);
    }
}

/// The plane's handle on a shared leg.
struct PlaneLeg(SharedLeg);

impl Leg for PlaneLeg {
    fn backlog(&self) -> (usize, usize) {
        self.0.backlog()
    }
    fn send(&self, frame: Bytes) -> bool {
        Leg::send(&*self.0, frame)
    }
}

/// An endpoint's way to its volunteer: whichever leg the pair has to it now.
#[cfg(not(target_family = "wasm"))]
#[derive(Debug)]
struct ToVolunteer {
    legs: Legs,
    volunteer: u64,
}

#[cfg(not(target_family = "wasm"))]
impl TunnelOutlet for ToVolunteer {
    fn send(&self, frame: Bytes) -> std::io::Result<()> {
        let leg = self.legs.lock().get(&self.volunteer).cloned();
        match leg {
            Some(leg) => TunnelOutlet::send(&*leg, frame),
            None => Err(std::io::Error::from(std::io::ErrorKind::NotConnected)),
        }
    }
}

/// What a requester tells a volunteer of the rate it expects. No admission reads it yet, and this
/// node measures no rate before the tunnel exists, so it sends none.
const NO_RATE_ESTIMATE_KBPS: u32 = 0;

impl VolunteerHub {
    /// The volunteers worth asking for a tunnel to `target`, best first (`forwarders_to_try`).
    pub(crate) fn forwarders_to(&self, target: u64, avoided: &AvoidedVolunteers) -> Vec<u64> {
        let volunteers = self.plane.node.lock().adverts().volunteers();
        let now = self.plane.epoch.elapsed();
        forwarders_to_try(target, &volunteers, &self.peers, avoided, now)
    }

    /// How many volunteers this session has adverts from.
    pub(crate) fn advertised_volunteers(&self) -> usize {
        self.plane.node.lock().adverts().volunteers().len()
    }

    /// Relay health: avoids `forwarder` for `target` when the `route` through it loses heavily
    /// while the leg to it stays clean (`relay_fault`). True when it did.
    pub(crate) fn avoid_if_faulty(
        &self,
        avoided: &mut AvoidedVolunteers,
        forwarder: u64,
        target: u64,
        route: &PathMeasurement,
        sustain: std::time::Duration,
    ) -> bool {
        let leg = self.peers.leg_measurement(forwarder);
        let fault = relay_fault(route, &leg, sustain);
        if fault {
            avoided.avoid(forwarder, target, self.plane.epoch.elapsed());
        }
        fault
    }

    /// Asks `forwarder` for a tunnel to `target` carrying `classes`, under the requester's limits.
    pub(crate) fn ask_for_tunnel(&self, target: u64, forwarder: u64, classes: PathClasses) {
        self.input(DriverInput::Attempt {
            target,
            forwarder,
            classes,
            est_kbps: NO_RATE_ESTIMATE_KBPS,
        });
    }

    /// Whether this session asked to use volunteers' tunnels (its `PeerRelayUse`).
    pub(crate) fn uses_peer_relay(&self) -> bool {
        self.plane.node.lock().settings().use_policy != PeerRelayUse::Never
    }

    /// `leg` is now the link to `peer`, or it has none.
    pub(crate) fn set_leg(&self, peer: u64, leg: Option<SharedLeg>) {
        let mut node = self.plane.node.lock();
        match leg {
            Some(leg) => {
                node.plane_mut()
                    .add_leg(peer, Box::new(PlaneLeg(leg.clone())));
                let _ = self.plane.legs.lock().insert(peer, leg);
            }
            None => {
                let _ = node.plane_mut().remove_leg(peer);
                let _ = self.plane.legs.lock().remove(&peer);
            }
        }
    }

    /// A tunnel frame `from` a peer, whole.
    pub(crate) fn on_frame(&self, from: u64, frame: Bytes) {
        let Framed::Tunnel { tid, .. } = classify(&frame) else {
            return;
        };
        #[cfg(not(target_family = "wasm"))]
        if self.to_endpoint(from, tid, &frame) {
            return;
        }
        let now = self.plane.epoch.elapsed();
        let mut node = self.plane.node.lock();
        let outcome = node
            .plane_mut()
            .on_frame(from, BytesMut::from(&frame[..]), now);
        match outcome {
            PlaneOutcome::Forwarded => {}
            PlaneOutcome::VpnDropped(drop) => {
                log::debug!(target: "citadel", "VPN frame from {from} on {tid} dropped: {drop:?}");
            }
            other => log::trace!(target: "citadel", "Tunnel frame from {from} on {tid}: {other:?}"),
        }
    }

    /// Delivers a tunnel frame to the end this node holds as `(from, tid)`; `false` when it holds
    /// none, and the frame is the plane's.
    #[cfg(not(target_family = "wasm"))]
    fn to_endpoint(&self, from: u64, tid: u32, frame: &Bytes) -> bool {
        let end = TunnelEnd { peer: from, tid };
        let inbound = self.plane.endpoints.lock().get(&end).cloned();
        let Some(tx) = inbound else {
            return false;
        };
        if tx.send(frame.slice(TUNNEL_HEADER_LEN..)).is_err() {
            // The route over this end is gone (its socket dropped): the end is free again.
            self.close_endpoint(from, tid);
        }
        true
    }

    /// Becomes the end `tid` of a tunnel `volunteer` forwards: the socket the pair's inner QUIC
    /// connection runs over. `None` when this node's own table already uses that end.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn open_endpoint(&self, volunteer: u64, tid: u32) -> Option<PeerRelaySocket> {
        let end = TunnelEnd {
            peer: volunteer,
            tid,
        };
        if !self.plane.node.lock().plane_mut().table_mut().reserve(end) {
            return None;
        }
        let (inbound, rx) = unbounded_channel();
        let _ = self.plane.endpoints.lock().insert(end, inbound);
        let outlet = Arc::new(ToVolunteer {
            legs: self.plane.legs.clone(),
            volunteer,
        });
        Some(PeerRelaySocket::new(tid, outlet, rx))
    }

    /// The tunnel ended: its frames are no longer this node's, and the end is free again.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn close_endpoint(&self, volunteer: u64, tid: u32) {
        self.plane.release_end(TunnelEnd {
            peer: volunteer,
            tid,
        });
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "hub_plane_tests.rs"]
mod tests;

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "hub_plane_rtc_tests.rs"]
mod rtc_tests;
