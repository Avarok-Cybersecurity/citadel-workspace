use std::time::Duration;

use citadel_io::tokio;
use citadel_io::tokio::time::{sleep, Instant};

use super::*;

/// One attempt: `(takes_ms, succeeds)`, yielding its name and how long it took.
type Attempt = (&'static str, u64, bool);

fn attempts(
    list: &[Attempt],
) -> impl Iterator<Item = impl Future<Output = io::Result<(&'static str, Duration)>>> + '_ {
    list.iter().map(|&(name, takes, succeeds)| async move {
        let began = Instant::now();
        sleep(Duration::from_millis(takes)).await;
        match succeeds {
            true => Ok((name, began.elapsed())),
            false => Err(io::Error::other(name)),
        }
    })
}

fn preference(head_start_ms: u64) -> TurnPreference {
    TurnPreference {
        preferred_head_start: Duration::from_millis(head_start_ms),
        ..TurnPreference::OWNER_DEFAULT
    }
}

async fn winner(
    ours: &[Attempt],
    cloudflare: &[Attempt],
    pref: TurnPreference,
) -> (io::Result<&'static str>, u64) {
    let began = Instant::now();
    let won = tiered(attempts(ours), attempts(cloudflare), STAGGER, &pref)
        .await
        .expect("attempts were given");
    (won, began.elapsed().as_millis() as u64)
}

#[tokio::test(start_paused = true)]
async fn our_relay_wins_when_both_allocate_and_it_is_within_the_margin() {
    // No head start: both race at once; Cloudflare answers first, ours 20 ms later (< 25 ms).
    let (won, at) = winner(&[("vps", 70, true)], &[("cf", 50, true)], preference(0)).await;
    assert_eq!((won.unwrap(), at), ("vps", 70));
    // Within the default head start ours is the only one asked.
    let (won, at) = winner(&[("vps", 300, true)], &[("cf", 1, true)], preference(500)).await;
    assert_eq!((won.unwrap(), at), ("vps", 300));
}

#[tokio::test(start_paused = true)]
async fn cloudflare_wins_when_our_relay_is_slower_than_the_margin() {
    let (won, at) = winner(&[("vps", 200, true)], &[("cf", 50, true)], preference(0)).await;
    // Chosen at 50 + 25 ms, without waiting for ours.
    assert_eq!((won.unwrap(), at), ("cf", 75));
    // With the head start: ours ran 550 ms by the time Cloudflare allocated in 50.
    let (won, at) = winner(&[("vps", 2000, true)], &[("cf", 50, true)], preference(500)).await;
    assert_eq!((won.unwrap(), at), ("cf", 550));
}

#[tokio::test(start_paused = true)]
async fn cloudflare_wins_at_once_when_our_relays_fail() {
    let (won, at) = winner(&[("vps", 30, false)], &[("cf", 50, true)], preference(500)).await;
    assert_eq!((won.unwrap(), at), ("cf", 80));
}

#[tokio::test(start_paused = true)]
async fn when_everything_fails_the_error_is_our_relays() {
    let (won, _) = winner(&[("vps", 30, false)], &[("cf", 10, false)], preference(0)).await;
    assert_eq!(won.unwrap_err().to_string(), "vps");
}

/// Negative control: without `prefer_owned` the priorities are ignored and the first wins.
#[tokio::test(start_paused = true)]
async fn a_plain_race_ignores_priority() {
    let servers = [
        TurnServerCredential::new("turn:vps:3478", "u", "p", None)
            .unwrap()
            .with_priority(0),
        TurnServerCredential::new("turns:cf:443", "u", "p", None)
            .unwrap()
            .with_priority(10),
    ];
    let refs: Vec<_> = servers.iter().collect();
    let plain = TurnPreference {
        prefer_owned: false,
        ..TurnPreference::OWNER_DEFAULT
    };
    let (one, none) = tiers(&refs, &plain);
    assert_eq!((one.len(), none.len()), (2, 0));
    let (ours, rest) = tiers(&refs, &TurnPreference::OWNER_DEFAULT);
    assert_eq!(ours[0].url.host, "vps");
    assert_eq!(rest[0].url.host, "cf");
    // And the same timings as above then go to Cloudflare, which answered first.
    let won = tiered(
        attempts(&[("vps", 70, true), ("cf", 50, true)]),
        attempts(&[]),
        Duration::ZERO,
        &plain,
    )
    .await;
    assert_eq!(won.unwrap().unwrap(), "cf");
}

#[test]
fn an_unranked_server_ranks_below_every_priority() {
    let servers = [
        TurnServerCredential::new("turn:x:3478", "u", "p", None).unwrap(),
        TurnServerCredential::new("turn:y:3478", "u", "p", None)
            .unwrap()
            .with_priority(255),
    ];
    let refs: Vec<_> = servers.iter().collect();
    let (ours, rest) = tiers(&refs, &TurnPreference::OWNER_DEFAULT);
    assert_eq!(
        (ours[0].url.host.as_str(), rest[0].url.host.as_str()),
        ("y", "x")
    );
}
