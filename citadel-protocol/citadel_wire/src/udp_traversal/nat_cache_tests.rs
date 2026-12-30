use super::*;
use crate::nat_identification::{IpTranslation, PortTranslation};
use citadel_io::tokio;
use std::sync::atomic::{AtomicUsize, Ordering};

fn servers() -> StunServers {
    "stun1.example:3478,stun2.example:3478,stun3.example:3478"
        .parse()
        .unwrap()
}

fn network(last: u8) -> Option<NetworkKey> {
    Some(NetworkKey::new(
        IpAddr::from([192, 168, 1, last]),
        servers(),
    ))
}

fn nat(delta: i32) -> NatType {
    NatType {
        ip_translation: IpTranslation::Identity,
        port_translation: PortTranslation::DeltaConstantOffset { delta },
        ..NatType::default()
    }
}

/// Identifies as `nat(delta)` (or fails), counting each identification.
async fn identify(count: &AtomicUsize, delta: Option<i32>) -> Result<NatType, ()> {
    count.fetch_add(1, Ordering::SeqCst);
    delta.map(nat).ok_or(())
}

fn delta(nat: &NatType) -> String {
    format!("{:?}", nat.port_translation)
}

#[tokio::test]
async fn one_network_is_identified_once() {
    let cache = NatCache::new(NAT_CACHE_TTL);
    let count = AtomicUsize::new(0);
    let first = cache
        .get_or_identify(network(2), identify(&count, Some(1)), || false)
        .await;
    let second = cache
        .get_or_identify(network(2), identify(&count, Some(2)), || false)
        .await;
    assert_eq!(
        count.load(Ordering::SeqCst),
        1,
        "identified twice on one network"
    );
    assert_eq!(delta(&first.unwrap()), delta(&second.unwrap()));
}

#[tokio::test]
async fn a_new_network_is_identified_afresh() {
    let cache = NatCache::new(NAT_CACHE_TTL);
    let count = AtomicUsize::new(0);
    let _ = cache
        .get_or_identify(network(2), identify(&count, Some(1)), || false)
        .await;
    let moved = cache
        .get_or_identify(network(3), identify(&count, Some(2)), || false)
        .await;
    assert_eq!(count.load(Ordering::SeqCst), 2);
    assert_eq!(delta(&moved.unwrap()), delta(&nat(2)));
    let other_servers = NetworkKey::new(
        IpAddr::from([192, 168, 1, 3]),
        "stun4.example:3478,stun5.example:3478,stun6.example:3478"
            .parse()
            .unwrap(),
    );
    let _ = cache
        .get_or_identify(Some(other_servers), identify(&count, Some(3)), || false)
        .await;
    assert_eq!(
        count.load(Ordering::SeqCst),
        3,
        "other STUN servers reused an answer"
    );
}

#[tokio::test]
async fn an_old_identification_is_not_reused() {
    let cache = NatCache::new(NAT_CACHE_TTL);
    let then = Instant::now();
    cache.put(network(2).unwrap(), nat(1), then);
    assert!(cache
        .get(&network(2).unwrap(), then + NAT_CACHE_TTL / 2)
        .is_some());
    assert!(cache
        .get(&network(2).unwrap(), then + NAT_CACHE_TTL)
        .is_none());
}

#[tokio::test]
async fn failures_and_unknown_networks_are_not_kept() {
    let cache = NatCache::new(NAT_CACHE_TTL);
    let count = AtomicUsize::new(0);
    assert!(cache
        .get_or_identify(network(2), identify(&count, None), || false)
        .await
        .is_err());
    let _ = cache
        .get_or_identify(network(2), identify(&count, Some(1)), || false)
        .await;
    assert_eq!(count.load(Ordering::SeqCst), 2, "a failure was kept");
    let _ = cache
        .get_or_identify(None, identify(&count, Some(1)), || false)
        .await;
    let _ = cache
        .get_or_identify(None, identify(&count, Some(1)), || false)
        .await;
    assert_eq!(count.load(Ordering::SeqCst), 4, "no route, yet reused");
}

#[tokio::test]
async fn an_invalidated_identification_is_made_again() {
    let cache = NatCache::new(NAT_CACHE_TTL);
    let count = AtomicUsize::new(0);
    let _ = cache
        .get_or_identify(network(2), identify(&count, Some(1)), || false)
        .await;
    cache.invalidate();
    let _ = cache
        .get_or_identify(network(2), identify(&count, Some(1)), || false)
        .await;
    assert_eq!(count.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn behind_a_tunnel_what_this_network_was_last_known_as_still_serves() {
    let cache = NatCache::new(NAT_CACHE_TTL);
    let count = AtomicUsize::new(0);
    let long_ago = Instant::now() - NAT_CACHE_TTL * 3;
    cache.put(network(2).unwrap(), nat(1), long_ago);
    cache.invalidate();
    let known = cache
        .get_or_identify(network(2), identify(&count, None), || true)
        .await;
    assert_eq!(delta(&known.unwrap()), delta(&nat(1)));
    let elsewhere = cache
        .get_or_identify(network(3), identify(&count, None), || true)
        .await;
    assert!(elsewhere.is_err(), "another network's answer was given");
    let unnamed = cache
        .get_or_identify(None, identify(&count, None), || true)
        .await;
    assert!(unnamed.is_err(), "an address not offered was given");
    let open = cache
        .get_or_identify(network(2), identify(&count, None), || false)
        .await;
    assert!(open.is_err(), "an answer was kept that can be asked for");
}
