//! The report of a running tunnel, by hand-fed paths, clocks and traffic.

use super::*;

const LOOK: Duration = Duration::from_secs(1);

fn on(carrier: VpnCarrier) -> Route {
    let rtt_ms = Some(20);
    Route { carrier, rtt_ms }
}

fn relay(name: &str) -> VpnCarrier {
    let name = Some(name.to_string());
    VpnCarrier::Relay { name }
}

/// Reports looked at a second apart, from second 0.
struct Looked {
    reports: Reports,
    traffic: Traffic,
    from: Instant,
}

impl Looked {
    fn start() -> Self {
        Self {
            reports: Reports::default(),
            traffic: Traffic::default(),
            from: Instant::now(),
        }
    }

    fn at(&mut self, second: u64, carrier: VpnCarrier) -> bool {
        let at = self.from + Duration::from_secs(second);
        let now_ms = 1_000 * second;
        self.reports
            .look(on(carrier), &self.traffic, now_ms, (at, LOOK))
    }

    fn live(&self) -> VpnLive {
        self.reports.live().expect("a tunnel runs")
    }
}

/// Control: report on a change only, and the page takes a quiet tunnel's report for out of date.
#[tokio::test]
async fn a_path_that_stays_is_reported_every_five_seconds_and_within_the_time_it_says() {
    let mut looked = Looked::start();
    let told: Vec<u64> = (0..=10)
        .filter(|second| looked.at(*second, VpnCarrier::Direct))
        .collect();
    assert_eq!(told, [0, 5, 10]);
    assert_eq!(looked.live().again_within_ms, 6_000);
    assert_eq!(looked.live().since_utc_ms, Some(0));
}

/// Controls: keep the first carrier, and the second look fails; count every move as another
/// carrier, and the relay's time starts anew.
#[tokio::test]
async fn a_move_is_reported_at_once_and_another_relay_is_the_same_carrier() {
    let mut looked = Looked::start();
    let named = relay("Avarok relay 1");
    for (second, carrier, since) in [
        (0, VpnCarrier::Direct, 0),
        (1, named, 1_000),
        (2, relay("Avarok relay 2"), 1_000),
        (3, VpnCarrier::Contact { cid: Some(7) }, 3_000),
        (4, VpnCarrier::Contact { cid: Some(8) }, 4_000),
    ] {
        assert!(looked.at(second, carrier.clone()), "{carrier:?}");
        assert_eq!(looked.live().carrier, Some(carrier));
        assert_eq!(looked.live().since_utc_ms, Some(since));
    }
}

#[tokio::test]
async fn rates_are_bits_per_second_and_unknown_until_an_interval_has_passed() {
    let mut looked = Looked::start();
    looked.at(0, VpnCarrier::Direct);
    let rates = |live: VpnLive| (live.sent_bps, live.received_bps);
    assert_eq!(rates(looked.live()), (None, None));
    looked.traffic.sent.store(5_000, Ordering::Relaxed);
    looked.traffic.received.store(50_000, Ordering::Relaxed);
    looked.at(5, VpnCarrier::Direct);
    assert_eq!(rates(looked.live()), (Some(8_000), Some(80_000)));
    looked.at(10, VpnCarrier::Direct);
    assert_eq!(rates(looked.live()), (Some(0), Some(0)), "nothing since");
}
