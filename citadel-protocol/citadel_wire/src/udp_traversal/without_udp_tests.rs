use super::*;
use crate::nat_identification::{IpTranslation, PortTranslation};
use citadel_io::time::sleep;
use citadel_io::tokio;

fn seen() -> Vec<SocketAddr> {
    vec!["203.0.113.7:40000".parse().unwrap()]
}

fn identified() -> NatType {
    NatType {
        ip_translation: IpTranslation::Identity,
        port_translation: PortTranslation::Identity,
        ..NatType::default()
    }
}

#[test]
fn either_end_without_udp_ends_the_punch_and_both_ends_know() {
    let (none, open) = (NatType::unidentified(None), identified());
    let addrs = seen();
    let blocked = End {
        nat: &none,
        seen: &[],
    };
    let free = End {
        nat: &open,
        seen: &addrs,
    };
    assert_eq!(no_udp(blocked, free), Some(NoUdp { here: true }));
    assert_eq!(no_udp(free, blocked), Some(NoUdp { here: false }));
    assert_eq!(no_udp(free, free), None);
}

#[test]
fn a_nat_nobody_can_predict_is_not_one_without_udp() {
    let (unpredictable, open) = (NatType::unidentified(None), identified());
    let addrs = seen();
    let free = End {
        nat: &open,
        seen: &addrs,
    };
    let answered = End {
        nat: &unpredictable,
        seen: &addrs,
    };
    let known = End {
        nat: &open,
        seen: &[],
    };
    assert_eq!(no_udp(answered, free), None);
    assert_eq!(no_udp(known, free), None);
}

const IDENTIFIES_IN: Duration = Duration::from_secs(3);
const ANSWERS_IN: Duration = Duration::from_millis(1500);

async fn identify(found: Result<u8, &'static str>) -> Result<u8, &'static str> {
    sleep(IDENTIFIES_IN).await;
    found
}

async fn answer(answer: Option<SocketAddr>) -> Option<SocketAddr> {
    sleep(ANSWERS_IN).await;
    answer
}

#[tokio::test(start_paused = true)]
async fn silence_ends_the_identification_and_an_answer_leaves_it_be() {
    let started = tokio::time::Instant::now();
    let none = unless_silent(identify(Ok(1)), answer(None), "silent").await;
    assert_eq!((none, started.elapsed()), (Err("silent"), ANSWERS_IN));

    let started = tokio::time::Instant::now();
    let found = unless_silent(identify(Ok(1)), answer(Some(seen()[0])), "silent").await;
    assert_eq!((found, started.elapsed()), (Ok(1), IDENTIFIES_IN));
}

#[test]
fn only_an_end_without_udp_shortens_the_wait_for_a_packet() {
    assert_eq!(answer_within(None), ANSWER_WITHIN);
    for here in [true, false] {
        assert!(answer_within(Some(NoUdp { here })) < ANSWER_WITHIN);
    }
}

#[tokio::test(start_paused = true)]
async fn servers_that_were_silent_are_waited_for_only_briefly_the_second_time() {
    let probe = |after: Duration| async move {
        sleep(after).await;
        seen()
    };
    let started = tokio::time::Instant::now();
    assert_eq!(seen_from(false, probe(IDENTIFIES_IN)).await, vec![]);
    assert_eq!(started.elapsed(), SECOND_LOOK);
    assert_eq!(seen_from(false, probe(SECOND_LOOK / 2)).await, seen());
    assert_eq!(seen_from(true, probe(IDENTIFIES_IN)).await, seen());
}
