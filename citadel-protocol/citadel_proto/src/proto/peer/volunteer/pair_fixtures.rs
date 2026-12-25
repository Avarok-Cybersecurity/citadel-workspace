//! Three sessions' hubs, joined pair by pair over real coordination endpoints, each pair fed
//! from its own path cell: the hookup a managed pair runs, short of the version check.

use std::sync::Arc;
use std::time::Duration;

use citadel_io::tokio;
use citadel_io::tokio::sync::mpsc;
use citadel_types::proto::volunteer::{
    NodeSettings, PeerRelayUse, RelayScope, TunnelCloseReason, VolunteerEvent, VolunteerRelayConfig,
};
use citadel_types::proto::{PathClass, PathClasses};
use embedded_semver::Semver;
use netbeam::sync::test_utils::create_streams_with_addrs;

use super::driver::VolunteerReport;
use super::hubs::VolunteerHubs;
use super::link::{LinkEnds, VolunteerLink};
use super::pair::serve;
use crate::constants::{PEER_RELAY_SINCE, VOLUNTEER_VPN_SINCE};
use crate::proto::peer::p2p_path::{P2pPathCell, P2pRoute};
use crate::proto::peer::p2p_path_quality::RouteQuality;
use citadel_types::proto::volunteer::{AcceptedTunnel, AvoidedVolunteers, ReadyTunnel};

pub(super) const A: u64 = 1;
pub(super) const B: u64 = 2;
pub(super) const C: u64 = 3;
pub(super) const BOUND: Duration = Duration::from_secs(10);

pub(super) fn gate() -> Option<u32> {
    version(PEER_RELAY_SINCE)
}

/// The release whose volunteer routes carry VPN frames on their own channel.
pub(super) fn vpn_tag() -> Option<u32> {
    version(VOLUNTEER_VPN_SINCE)
}

fn version((major, minor, patch): (u8, u8, u8)) -> Option<u32> {
    Semver::new(major as usize, minor as usize, patch as usize)
        .to_u32()
        .ok()
}

pub(super) fn direct_cell(datagram: usize) -> P2pPathCell {
    let cell = P2pPathCell::server_relayed();
    let quality = RouteQuality {
        relay: Default::default(),
        rtt: Some(Duration::from_millis(12)),
    };
    cell.set_attached(P2pRoute::Direct, quality);
    cell.observe_datagram(cell.route_epoch(), Some(datagram));
    cell
}

pub(super) struct Session {
    cid: u64,
    volunteer: bool,
    pub(super) hubs: Arc<VolunteerHubs>,
    reports: mpsc::UnboundedReceiver<VolunteerReport>,
    tx: mpsc::UnboundedSender<VolunteerReport>,
}

impl Session {
    /// The application gives the session its settings, a volunteer's VPN relay `vpn_relay`.
    pub(super) fn start_with(&self, vpn_relay: bool) {
        let settings = NodeSettings {
            volunteer: match self.volunteer {
                true => VolunteerRelayConfig::CONSERVATIVE.with_vpn_relay(vpn_relay),
                false => VolunteerRelayConfig::DISABLED,
            },
            use_policy: PeerRelayUse::Volunteers(RelayScope::SameWorkspace),
            relay_only: false,
        };
        let tx = self.tx.clone();
        let report = Box::new(move |r| drop(tx.send(r)));
        self.hubs.set(self.cid, settings, None, report);
    }
}

fn session(cid: u64, volunteer: bool) -> Session {
    let (tx, reports) = mpsc::unbounded_channel();
    let hubs = Arc::new(VolunteerHubs::default());
    Session {
        cid,
        volunteer,
        hubs,
        reports,
        tx,
    }
}

/// A pair whose routes never attach: no frames arrive and no leg is ever live.
pub(super) fn no_routes() -> LinkEnds {
    VolunteerLink::new().1
}

/// Joins `x` and `y` by a pair, on a direct route or on the server relay; returns each end's cell.
async fn pair(
    x: (u64, &Session),
    y: (u64, &Session),
    direct: bool,
    at: Option<u32>,
) -> (P2pPathCell, P2pPathCell) {
    let (ex, ey) = create_streams_with_addrs().await;
    let cell = || match direct {
        true => direct_cell(1252),
        false => P2pPathCell::server_relayed(),
    };
    let (cx, cy) = (cell(), cell());
    let (hx, hy) = (x.1.hubs.subscribe(x.0), y.1.hubs.subscribe(y.0));
    let (cellx, celly) = (cx.clone(), cy.clone());
    let (px, py) = (y.0, x.0);
    drop(tokio::task::spawn_local(async move {
        serve(&ex, hx, px, at, cellx, no_routes()).await
    }));
    drop(tokio::task::spawn_local(async move {
        serve(&ey, hy, py, at, celly, no_routes()).await
    }));
    (cx, cy)
}

pub(super) async fn next(s: &mut Session) -> VolunteerReport {
    tokio::time::timeout(BOUND, s.reports.recv())
        .await
        .expect("a report")
        .unwrap()
}

pub(super) struct World {
    pub(super) a: Session,
    pub(super) b: Session,
    pub(super) c: Session,
    pub(super) b_to_c: P2pPathCell,
    pub(super) b_to_a: P2pPathCell,
    pub(super) ready: ReadyTunnel,
    pub(super) accepted: AcceptedTunnel,
}

/// When the sessions get their settings: before their pairs start, or after.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Settings {
    First,
    Late,
}

pub(super) async fn tunnel_up(when: Settings) -> World {
    tunnel_up_at(when, gate(), false).await
}

/// [`tunnel_up`] with every session on `at`, and B's VPN relay `b_vpn`.
pub(super) async fn tunnel_up_at(when: Settings, at: Option<u32>, b_vpn: bool) -> World {
    let (mut a, mut b, mut c) = (session(A, false), session(B, true), session(C, false));
    let start = || [&a, &b, &c].into_iter().for_each(|s| s.start_with(b_vpn));
    if when == Settings::First {
        start();
    }
    let (_, b_to_a) = pair((A, &a), (B, &b), true, at).await;
    let (b_to_c, _) = pair((B, &b), (C, &c), true, at).await;
    // A reaches C only over the server relay: the case a tunnel is for.
    let _ = pair((A, &a), (C, &c), false, at).await;
    if when == Settings::Late {
        tokio::time::sleep(Duration::from_millis(300)).await;
        start();
    }
    // The first refresh of every pair runs at once; give the topic a moment to open.
    tokio::time::sleep(Duration::from_millis(300)).await;
    let hub = a.hubs.subscribe(A).borrow().clone().unwrap();
    let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
    // As a pair's explorer asks: the best volunteer towards C, once B's advert is in.
    let avoided = AvoidedVolunteers::default();
    let forwarders = tokio::time::timeout(BOUND, async {
        loop {
            let found = hub.forwarders_to(C, &avoided);
            if !found.is_empty() {
                return found;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("B offered itself to A");
    assert_eq!(forwarders, [B]);
    hub.ask_for_tunnel(C, B, classes);
    let VolunteerReport::Ready(ready) = next(&mut a).await else {
        panic!("A not ready")
    };
    assert_eq!((ready.forwarder, ready.target, ready.mtu), (B, C, 1247));
    let VolunteerReport::Accepted(accepted) = next(&mut c).await else {
        panic!("C did not accept")
    };
    assert!(matches!(
        next(&mut b).await,
        VolunteerReport::Event(VolunteerEvent::TunnelOpened { .. })
    ));
    World {
        a,
        b,
        c,
        b_to_c,
        b_to_a,
        ready,
        accepted,
    }
}

pub(super) fn assert_leg_lost(report: VolunteerReport) {
    match report {
        VolunteerReport::Event(VolunteerEvent::TunnelClosed(c)) => {
            assert_eq!(c.reason, TunnelCloseReason::LegLost)
        }
        other => panic!("{other:?}"),
    }
}

/// `spawn!` is a local spawn in this build.
pub(super) async fn local(test: impl std::future::Future<Output = ()>) {
    tokio::task::LocalSet::new().run_until(test).await
}
