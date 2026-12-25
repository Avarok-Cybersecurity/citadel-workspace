//! Each session's volunteer relaying: one driver, the live directory its pairs feed, and the
//! frame queue towards each pair. A session takes part only once the application has given it
//! settings (`SetVolunteerRelay`); until then it neither volunteers nor asks for or accepts a
//! tunnel, and its pairs open no control topic.

use std::collections::HashMap;
use std::sync::Arc;

use citadel_io::time::Instant;
use citadel_io::tokio::sync::{mpsc, watch};
use citadel_io::Mutex;
use citadel_types::proto::volunteer::{Leg, NodeSettings, PeerRelayUse, VolunteerNode};

use super::driver::{ControlSink, Driver, DriverInput, VolunteerReport};
use super::facts::{LivePeers, TrustedNodeCheck};
use super::hub_tunnels::TunnelNotices;
use crate::proto::traffic::NodeTraffic;

/// Whether this build can be a tunnel's end. A browser cannot: an end runs the pair's own QUIC
/// connection over the tunnel, and a browser has no QUIC endpoint, so it only ever forwards.
pub(crate) const HOLDS_ENDPOINTS: bool = cfg!(not(target_family = "wasm"));

/// `settings` as a build that can or cannot hold a tunnel's end may run them: one that cannot
/// never uses a volunteer, which refuses both the requester's and the target's part.
pub(crate) fn as_built(settings: NodeSettings, holds_endpoints: bool) -> NodeSettings {
    match holds_endpoints {
        true => settings,
        false => NodeSettings {
            use_policy: PeerRelayUse::Never,
            ..settings
        },
    }
}

/// A forwarding leg, whatever link it rides.
pub(crate) type HubLeg = Box<dyn Leg + Send>;

/// Where a session's reports go: its kernel.
pub(crate) type ReportSink = Box<dyn Fn(VolunteerReport) + Send>;

#[derive(Default)]
struct Links(Mutex<HashMap<u64, mpsc::UnboundedSender<Vec<u8>>>>);

impl ControlSink for Arc<Links> {
    fn send(&self, to: u64, frame: Vec<u8>) {
        match self.0.lock().get(&to) {
            Some(tx) => {
                let _ = tx.send(frame);
            }
            None => {
                log::debug!(target: super::LOG_TARGET, "No volunteer control link to {to}; frame dropped")
            }
        }
    }
}

pub(crate) struct VolunteerHub {
    inputs: mpsc::UnboundedSender<DriverInput>,
    links: Arc<Links>,
    pub(crate) peers: LivePeers,
    plane: Arc<plane::DataPlane>,
    /// The tunnel end this session holds towards each peer.
    pub(crate) tunnels: Arc<TunnelNotices>,
    /// Bumped on each volunteer's word on VPN relay (`relays_vpn`).
    vpn_words: watch::Sender<u64>,
    /// The node's counters: what this hub forwards for others is counted there.
    traffic: NodeTraffic,
}

impl VolunteerHub {
    /// Starts a session's driver with `settings`; it runs until the hub is dropped.
    fn start(
        settings: NodeSettings,
        trusted: Option<TrustedNodeCheck>,
        report: ReportSink,
        traffic: NodeTraffic,
    ) -> Arc<Self> {
        let epoch = Instant::now();
        let node: VolunteerNode<HubLeg> = VolunteerNode::new(settings, epoch.elapsed());
        let (inputs, inputs_rx) = mpsc::unbounded_channel();
        let (reports, mut reports_rx) = mpsc::unbounded_channel();
        let links = Arc::new(Links::default());
        let peers = LivePeers::new(trusted);
        let node = Arc::new(Mutex::new(node));
        let plane = Arc::new(plane::DataPlane::new(node.clone(), epoch));
        let vpn_words = watch::Sender::new(0);
        let driver = Driver {
            node,
            sink: links.clone(),
            dir: peers.clone(),
            reports,
            vpn_words: vpn_words.clone(),
            epoch,
        };
        spawn!(driver.run(inputs_rx));
        let tunnels = Arc::new(TunnelNotices::default());
        let noted = tunnels.clone();
        let ends = plane.clone();
        spawn!(async move {
            while let Some(r) = reports_rx.recv().await {
                noted.note(&r);
                if let VolunteerReport::Ended(end) = &r {
                    log::info!(target: super::LOG_TARGET, "Volunteer {} closed this session's tunnel end {}; the route over it ends now", end.peer, end.tid);
                    ends.release_end(*end);
                }
                report(r);
            }
        });
        Arc::new(Self {
            inputs,
            links,
            peers,
            plane,
            tunnels,
            vpn_words,
            traffic,
        })
    }

    /// Whether `volunteer` relays VPN frames now, by its last word; off until it said, and always
    /// off in a build without the `vpn` feature, which reads no word.
    pub(crate) fn relays_vpn(&self, volunteer: u64) -> bool {
        #[cfg(feature = "vpn")]
        return self.plane.node.lock().vpn_relays(volunteer);
        #[cfg(not(feature = "vpn"))]
        return {
            let _ = volunteer;
            false
        };
    }

    /// Each word a volunteer says of its VPN relay, from now on.
    pub(crate) fn vpn_words(&self) -> watch::Receiver<u64> {
        self.vpn_words.subscribe()
    }

    pub(crate) fn input(&self, input: DriverInput) {
        let _ = self.inputs.send(input);
    }

    /// The frames the driver sends `peer`, until [`Self::detach`].
    pub(crate) fn attach(&self, peer: u64) -> mpsc::UnboundedReceiver<Vec<u8>> {
        let (tx, rx) = mpsc::unbounded_channel();
        self.links.0.lock().insert(peer, tx);
        rx
    }

    /// `peer`'s pair is gone: no more frames to it, no leg, and its tunnels close.
    pub(crate) fn detach(&self, peer: u64) {
        self.links.0.lock().remove(&peer);
        self.set_leg(peer, None);
        self.peers.remove(peer);
        self.input(DriverInput::LegsChanged);
    }
}

/// Every session's hub slot, by session CID.
#[derive(Default)]
pub(crate) struct VolunteerHubs {
    slots: Mutex<HashMap<u64, watch::Sender<Option<Arc<VolunteerHub>>>>>,
    /// Where every hub counts what it forwards: the node's own counters.
    traffic: NodeTraffic,
}

impl VolunteerHubs {
    /// Hubs whose forwarding counts in `traffic`.
    pub(crate) fn counting_into(traffic: NodeTraffic) -> Self {
        Self {
            slots: Mutex::default(),
            traffic,
        }
    }

    #[cfg(test)]
    pub(crate) fn traffic(&self) -> &NodeTraffic {
        &self.traffic
    }

    /// The session's hub, now or once the application gives it settings.
    pub(crate) fn subscribe(&self, session_cid: u64) -> watch::Receiver<Option<Arc<VolunteerHub>>> {
        self.slot(session_cid).subscribe()
    }

    /// Gives the session `settings`: its hub starts with them, or takes them at runtime.
    pub(crate) fn set(
        &self,
        session_cid: u64,
        settings: NodeSettings,
        trusted: Option<TrustedNodeCheck>,
        report: ReportSink,
    ) {
        let settings = as_built(settings, HOLDS_ENDPOINTS);
        let slot = self.slot(session_cid);
        let running = slot.borrow().clone();
        match running {
            Some(hub) => {
                hub.peers.set_trusted(trusted);
                hub.input(DriverInput::Settings(settings));
            }
            None => {
                let _ = slot.send_replace(Some(VolunteerHub::start(
                    settings,
                    trusted,
                    report,
                    self.traffic.clone(),
                )));
            }
        }
    }

    /// The session ended: its hub stops once its pairs let go of it.
    pub(crate) fn remove(&self, session_cid: u64) {
        if let Some(slot) = self.slots.lock().remove(&session_cid) {
            let _ = slot.send_replace(None);
        }
    }

    fn slot(&self, session_cid: u64) -> watch::Sender<Option<Arc<VolunteerHub>>> {
        self.slots
            .lock()
            .entry(session_cid)
            .or_insert_with(|| watch::channel(None).0)
            .clone()
    }
}

#[path = "hub_plane.rs"]
pub(crate) mod plane;
