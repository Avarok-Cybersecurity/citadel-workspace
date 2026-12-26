//! The relay-address cache: one lookup per host at a time, answers that stand for their TTL, and
//! a snapshot that never waits. The resolver is the test's (relay_ips_tests.rs says why).

use super::super::relay_ips::tests::{both, Scripted};
use super::super::relay_ips::{Lookup, RelayIpTiming};
use super::RelayIpCache;
use crate::kernel::topology::origin::RelayPlace;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tokio::time::Instant;

const TIMING: RelayIpTiming = RelayIpTiming {
    within: Duration::from_secs(3),
    resolved_for: Duration::from_secs(300),
    unresolved_for: Duration::from_secs(30),
};
const HOST: &str = "turn1.example.net";

fn cache() -> Arc<RelayIpCache> {
    let resolver = Scripted::new(both, Duration::from_millis(5));
    Arc::new(RelayIpCache::new(Arc::new(resolver), TIMING))
}

fn ips() -> Vec<String> {
    vec!["203.0.113.7".into(), "2001:db8::7".into()]
}

#[test]
fn a_host_has_one_lookup_at_a_time_and_its_answer_stands_for_its_ttl() {
    let cache = cache();
    let t0 = Instant::now();
    assert_eq!(cache.read(HOST, t0), (None, true), "pending: start one");
    assert_eq!(cache.read(HOST, t0), (None, false), "one in flight");
    cache.record(HOST, Lookup::Resolved(ips()), t0);
    let fresh = t0 + TIMING.resolved_for - Duration::from_secs(1);
    assert_eq!(cache.read(HOST, fresh), (Some(ips()), false));
    // Lapsed: still shown while its refresh runs.
    let lapsed = t0 + TIMING.resolved_for;
    assert_eq!(cache.read(HOST, lapsed), (Some(ips()), true));
    assert_eq!(cache.read(HOST, lapsed), (Some(ips()), false));
}

#[test]
fn a_failure_shows_nothing_and_is_retried_sooner() {
    let cache = cache();
    let t0 = Instant::now();
    assert!(cache.read(HOST, t0).1);
    cache.record(HOST, Lookup::Unresolved, t0);
    let before = t0 + TIMING.unresolved_for - Duration::from_secs(1);
    assert_eq!(cache.read(HOST, before), (None, false));
    let after = t0 + TIMING.unresolved_for;
    assert_eq!(cache.read(HOST, after), (None, true));
}

#[tokio::test(start_paused = true)]
async fn a_snapshot_shows_pending_then_the_answer_once_it_lands() {
    let resolver = Arc::new(Scripted::new(both, Duration::from_millis(5)));
    let cache = Arc::new(RelayIpCache::new(resolver.clone(), TIMING));
    let (tx, rx) = tokio::sync::oneshot::channel();
    let place = RelayPlace {
        address: Some(HOST.into()),
        ..RelayPlace::UNKNOWN
    };
    let pending = cache.placed(place.clone(), move || {
        let _ = tx.send(());
    });
    assert_eq!(pending.ips, None, "a snapshot never waits on the lookup");
    rx.await.expect("the lookup landed and said so");
    let landed = cache.placed(place, || {});
    assert_eq!(landed.ips, Some(ips()));
    assert_eq!(
        resolver.asked.load(Ordering::SeqCst),
        1,
        "the answer is cached"
    );
}

#[tokio::test(start_paused = true)]
async fn a_literal_relay_and_an_unaddressed_one_need_no_lookup() {
    let resolver = Arc::new(Scripted::new(both, Duration::from_millis(5)));
    let cache = Arc::new(RelayIpCache::new(resolver.clone(), TIMING));
    let literal = RelayPlace {
        address: Some("[2001:db8::7]".into()),
        ..RelayPlace::UNKNOWN
    };
    let placed = cache.placed(literal, || panic!("no lookup ran"));
    assert_eq!(placed.ips, Some(vec!["2001:db8::7".to_owned()]));
    assert_eq!(cache.placed(RelayPlace::UNKNOWN, || {}).ips, None);
    assert_eq!(resolver.asked.load(Ordering::SeqCst), 0);
}
