use std::time::Duration;

use super::*;

const S: fn(u64) -> Duration = Duration::from_secs;

fn cfg(tunnels: u16) -> VolunteerRelayConfig {
    let c = VolunteerRelayConfig::CONSERVATIVE;
    let mut limits = VolunteerLimits::DEFAULTS;
    limits.network.tunnels = ResourceLimit {
        total: tunnels,
        per_peer: tunnels,
    };
    VolunteerRelayConfig::new(
        limits,
        c.classes(),
        RelayScope::SameWorkspace,
        c.idle_timeout(),
        c.requests_per_minute(),
    )
    .unwrap()
}

#[test]
fn headroom_falls_with_the_tunnels_in_use() {
    let c = cfg(6);
    let seen: Vec<Headroom> = (0..=7).map(|open| headroom(&c, open)).collect();
    use Headroom::*;
    assert_eq!(seen, [High, High, High, Medium, Medium, Low, Low, Low]);
    assert_eq!(headroom(&VolunteerRelayConfig::DISABLED, 0), Low);
}

#[test]
fn a_peer_gets_at_most_one_advert_per_interval() {
    let mut p = AdvertPacer::default();
    let c = cfg(4);
    let first = p.next(1, &c, 0, S(0)).unwrap();
    assert!(first.volunteer);
    assert_eq!(first.scope, AdvertScope::SameWorkspace);
    assert_eq!(p.next(1, &c, 0, S(29)), None);
    assert!(p.next(2, &c, 0, S(29)).is_some(), "per peer");
    let again = p.next(1, &c, 0, ADVERT_INTERVAL).unwrap();
    assert!(again.seq > first.seq);
}

#[test]
fn a_trusted_node_scope_is_advertised_without_its_name() {
    let mut p = AdvertPacer::default();
    let named = VolunteerRelayConfig::new(
        VolunteerLimits::DEFAULTS,
        VolunteerRelayConfig::CONSERVATIVE.classes(),
        RelayScope::TrustedNode("finance".into()),
        S(60),
        4,
    )
    .unwrap();
    let a = p.next(1, &named, 0, S(0)).unwrap();
    assert_eq!(a.scope, AdvertScope::TrustedNode);
    assert!(!format!("{a:?}").contains("finance"));
}

#[test]
fn a_disabled_volunteer_advertises_that_it_does_not_forward() {
    let mut p = AdvertPacer::default();
    let a = p.next(1, &VolunteerRelayConfig::DISABLED, 0, S(0)).unwrap();
    assert!(!a.volunteer);
}

fn advert(seq: u64, volunteer: bool) -> VolunteerAdvert {
    VolunteerAdvert {
        seq,
        volunteer,
        scope: AdvertScope::SameWorkspace,
        headroom: Headroom::Medium,
    }
}

#[test]
fn the_book_keeps_only_newer_adverts_no_more_often_than_the_interval() {
    let mut b = AdvertBook::default();
    assert!(b.observe(5, advert(2, true), S(0)));
    assert!(!b.observe(5, advert(3, false), S(10)), "too soon");
    assert!(!b.observe(5, advert(1, false), S(40)), "stale seq");
    assert!(!b.observe(5, advert(2, false), S(40)), "replayed seq");
    assert_eq!(b.volunteers(), [(5, Headroom::Medium)]);
    assert!(b.observe(5, advert(3, false), S(40)));
    assert!(b.volunteers().is_empty());
}

#[test]
fn the_book_lists_volunteers_in_peer_order_and_forgets() {
    let mut b = AdvertBook::default();
    b.observe(9, advert(1, true), S(0));
    b.observe(4, advert(1, true), S(0));
    b.observe(6, advert(1, false), S(0));
    assert_eq!(
        b.volunteers().iter().map(|v| v.0).collect::<Vec<_>>(),
        [4, 9]
    );
    b.forget(9);
    assert_eq!(b.volunteers().len(), 1);
}
