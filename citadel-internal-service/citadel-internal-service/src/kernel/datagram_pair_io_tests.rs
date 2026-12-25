use super::*;

fn grant(url: &str) -> PairSeatGrant {
    PairSeatGrant {
        relay_id: "turn1".into(),
        url: url.into(),
        expires_at: 600,
        renew_by: 480,
    }
}

#[test]
fn a_grant_becomes_the_seat_it_names_and_keeps_its_times() {
    let seat = granted(
        grant("https://turn1.wt.avarok.net/p/token"),
        WebTransportPathTrust::WebPki,
    )
    .expect("a seat");
    assert_eq!(
        (seat.relay_id.as_str(), seat.expires_at, seat.renew_by),
        ("turn1", 600, 480)
    );
    assert!(
        !format!("{seat:?}").contains("token"),
        "the URL is a credential"
    );
}

#[test]
fn a_url_that_is_no_seat_is_no_grant() {
    assert!(granted(grant("not a url"), WebTransportPathTrust::WebPki).is_none());
}

#[test]
fn a_seat_outlives_the_edge_idle_limit_only_while_kept_alive() {
    // deploy/wt-edge closes a pair idle for 120 s: the keep-alive must beat that by far.
    assert!(PAIR_SEAT_TIMINGS.keep_alive < PAIR_SEAT_TIMINGS.max_idle);
    assert!(PAIR_SEAT_TIMINGS.max_idle < Duration::from_secs(120));
}
