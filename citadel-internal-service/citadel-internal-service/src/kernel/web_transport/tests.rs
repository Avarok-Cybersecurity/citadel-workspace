//! The standby path's pure core (`measure`) and its per-session state (`standby`), over an
//! in-memory server and prober. The real dial is probe_native_tests.rs, against a real edge.

use super::measure::{judge, ProbeFailure, ProbeSamples, ProbeStage, UNUSABLE_LOSS_PCT};
use super::*;
use crate::kernel::server_link::SessionLink;
use citadel_internal_service_types::WebTransportState;
use parking_lot::Mutex;
use std::sync::{Arc, OnceLock};

pub(super) fn route() -> WebTransportRoute {
    WebTransportRoute {
        relay_id: "turn1".into(),
        relay_host: "turn1.avarok.net".into(),
        url: "https://turn1.wt.avarok.net/t/acme".into(),
        probe_url: "https://turn1.wt.avarok.net/probe".into(),
        trust: WebTransportTrust::WebPki,
        label: "Avarok relay 1".into(),
        region: "US East".into(),
        country: "US".into(),
    }
}

pub(super) fn samples(rtts: &[f64], sent: u32, echoed: u32) -> ProbeSamples {
    ProbeSamples {
        dial_ms: 80.0,
        echo_rtts_ms: rtts.to_vec(),
        datagrams_sent: sent,
        datagrams_echoed: echoed,
    }
}

#[test]
fn the_round_trip_is_the_median_and_loss_is_the_share_not_echoed() {
    let m = judge(&Ok(samples(&[40.0, 10.0, 30.0, 20.0], 20, 19))).unwrap();
    assert_eq!((m.rtt_ms, m.loss_pct, m.samples), (25.0, Some(5.0), 4));
    // No datagram could be sent: loss is unknown, never reported as zero.
    assert_eq!(judge(&Ok(samples(&[7.0], 0, 0))).unwrap().loss_pct, None);
}

#[test]
fn an_edge_that_echoes_nothing_or_loses_half_is_not_a_path() {
    let silent = judge(&Ok(samples(&[], 20, 20))).unwrap_err();
    assert_eq!(silent.stage, ProbeStage::Echo);
    let lossy = judge(&Ok(samples(&[9.0], 20, 10))).unwrap_err();
    assert!(lossy.reason.contains("50%"), "{lossy:?}");
    // Just under the line is still a path.
    assert!(judge(&Ok(samples(&[9.0], 20, 11))).is_ok());
    assert_eq!(UNUSABLE_LOSS_PCT, 50.0);
}

#[test]
fn the_upgrade_setting_is_spelled_out_and_the_edge_is_dialled_where_the_probe_url_says() {
    assert_eq!("off".parse(), Ok(WebTransportUpgrade::Off));
    assert_eq!("measure".parse(), Ok(WebTransportUpgrade::Measure));
    assert_eq!(
        "upgrade".parse(),
        Ok(WebTransportUpgrade::Upgrade(super::AGENT_UPGRADE_POLICY))
    );
    assert!("".parse::<WebTransportUpgrade>().is_err());
    assert!("on".parse::<WebTransportUpgrade>().is_err());
    // Required: neither given (or both empty) is refused, never defaulted; the variable wins.
    assert!(resolve(None, None).unwrap_err().contains(WEBTRANSPORT_FLAG));
    assert!(resolve(Some(""), Some("")).is_err());
    assert_eq!(
        resolve(Some("measure"), Some("off")),
        Ok(WebTransportUpgrade::Measure)
    );
    assert_eq!(resolve(Some(""), Some("off")), Ok(WebTransportUpgrade::Off));
    assert!(resolve(None, Some("yes")).is_err());
    assert_eq!(
        route().edge_authority(),
        Some(("turn1.wt.avarok.net".into(), 443))
    );
    let local = WebTransportRoute {
        probe_url: "https://localhost:4433/probe".into(),
        ..route()
    };
    assert_eq!(local.edge_authority(), Some(("localhost".into(), 4433)));
}

/// A server that answers each question (its offer is the codec's), by handing the answer frame straight back.
pub(super) struct Server {
    standby: OnceLock<Arc<WebTransportStandby>>,
    asked: Mutex<u32>,
}

pub(super) struct Codec(pub Option<WebTransportRoute>);

impl WebTransportRouteCodec for Codec {
    fn route_query(&self, tag: u64) -> Result<Vec<u8>, String> {
        Ok(format!("ask {tag}").into_bytes())
    }
    fn classify(&self, frame: &[u8]) -> RouteSignal {
        let text = String::from_utf8_lossy(frame);
        match text.strip_prefix("route ").and_then(|t| t.parse().ok()) {
            Some(tag) => RouteSignal::Answer {
                tag,
                route: self.0.clone().map(Box::new),
                reason: None,
            },
            None => RouteSignal::Unrelated,
        }
    }
}

impl SessionLink for Server {
    fn send_to_server(
        &self,
        cid: u64,
        frame: Vec<u8>,
    ) -> futures::future::BoxFuture<'static, Result<(), String>> {
        *self.asked.lock() += 1;
        let tag = String::from_utf8(frame).unwrap().replace("ask ", "");
        let standby = self.standby.get().unwrap().clone();
        Box::pin(async move {
            assert!(!standby.on_server_frame(cid, format!("route {tag}").as_bytes()));
            Ok(())
        })
    }
}

struct Prober(ProbeOutcome);

impl WebTransportProber for Prober {
    fn probe(&self, _: WebTransportRoute) -> futures::future::BoxFuture<'static, ProbeOutcome> {
        let outcome = self.0.clone();
        Box::pin(async move { outcome })
    }
}

fn session(
    offer: Option<WebTransportRoute>,
    outcome: ProbeOutcome,
) -> (Arc<WebTransportStandby>, Arc<Server>) {
    session_with(offer, Arc::new(Prober(outcome)), None)
}

/// A standby whose server offers `offer`, measuring with `prober`, upgrading under `upgrade`.
pub(super) fn session_with(
    offer: Option<WebTransportRoute>,
    prober: Arc<dyn WebTransportProber>,
    upgrade: Option<super::UpgradePolicy>,
) -> (Arc<WebTransportStandby>, Arc<Server>) {
    let standby = Arc::new(WebTransportStandby::new(
        Arc::new(Codec(offer)),
        prober,
        upgrade,
    ));
    let server = Arc::new(Server {
        standby: OnceLock::new(),
        asked: Mutex::new(0),
    });
    let _ = server.standby.set(standby.clone());
    (standby, server)
}

#[tokio::test]
async fn a_route_that_measures_well_is_a_standby_path_with_its_figures() {
    let (standby, server) = session(Some(route()), Ok(samples(&[12.0, 14.0, 13.0], 20, 20)));
    standby.begin(7);
    standby.measure_once(7, server.as_ref()).await;
    let view = standby.view(7).unwrap();
    assert_eq!(
        (view.state, view.route),
        (WebTransportState::Standby, route())
    );
    let measured = view.measured.unwrap();
    assert_eq!((measured.rtt_ms, measured.loss_pct), (13.0, Some(0.0)));
    assert_eq!(standby.view(8), None, "another session has no view");
}

#[tokio::test]
async fn a_route_that_fails_is_unreachable_with_why_and_no_route_draws_nothing() {
    let failure = ProbeFailure {
        stage: ProbeStage::Dial,
        reason: "UDP blocked".into(),
    };
    let (standby, server) = session(Some(route()), Err(failure));
    standby.begin(7);
    standby.measure_once(7, server.as_ref()).await;
    let view = standby.view(7).unwrap();
    assert_eq!(view.state, WebTransportState::Unreachable);
    assert!(view.failure.unwrap().contains("UDP blocked"));

    let (standby, server) = session(None, Ok(samples(&[1.0], 0, 0)));
    standby.begin(7);
    standby.measure_once(7, server.as_ref()).await;
    assert_eq!(standby.view(7), None);
    assert_eq!(*server.asked.lock(), 1);
}

#[tokio::test]
async fn a_forgotten_session_keeps_no_view_and_other_frames_reach_the_windows() {
    let (standby, server) = session(Some(route()), Ok(samples(&[5.0], 0, 0)));
    standby.begin(7);
    standby.forget(7);
    standby.measure_once(7, server.as_ref()).await;
    assert_eq!(standby.view(7), None);
    assert!(standby.on_server_frame(7, b"workspace traffic"));
    // An answer nobody asked for is still kept from the windows.
    assert!(!standby.on_server_frame(7, b"route 99"));
}

/// `Off` leaves the service with no standby at all, so connect_install spawns nothing, the
/// readers keep no frame, and the codec and prober are never called; `Measure` installs one.
#[test]
fn off_installs_nothing_to_ask_or_dial_and_measure_installs_the_standby() {
    use crate::kernel::CitadelWorkspaceService;
    use citadel_internal_service_connector::io_interface::in_memory::InMemoryInterface;
    type Svc = CitadelWorkspaceService<InMemoryInterface, citadel_sdk::prelude::StackedRatchet>;
    let service = |upgrade| {
        let transfers = tempfile::tempdir().expect("temp dir");
        let (_connector, svc): (_, Svc) = CitadelWorkspaceService::new_in_memory(
            crate::SERVER_RECONNECT,
            crate::BrowserTransferRoot::at(transfers.path().to_path_buf()),
            crate::kernel::requests::file::os_launcher_fake::recording(),
            citadel_sdk::prelude::CertVerification::SelfSignedAccepted,
            crate::tenant_host::for_tests(),
        );
        let codec = Arc::new(Codec(Some(route())));
        let prober = Arc::new(Prober(Ok(samples(&[1.0], 0, 0))));
        let svc = svc.with_web_transport(upgrade, codec.clone(), prober.clone());
        // Only the service holds another reference when it installed a standby.
        (
            svc.web_transport.is_some(),
            Arc::strong_count(&codec),
            Arc::strong_count(&prober),
        )
    };
    assert_eq!(service(WebTransportUpgrade::Off), (false, 1, 1));
    assert_eq!(service(WebTransportUpgrade::Measure), (true, 2, 2));
}
