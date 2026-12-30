//! A wake ends a heal's wait, within its bounds. The clock is the runtime's, paused: time moves
//! only when every task waits, so each start is exact.
use super::*;
use crate::proto::link::reattach::v3::bucket::Bucket;
use crate::proto::link::{RuntimeClock, PRODUCTION_LINK_POLICY as POLICY};
use citadel_io::tokio;
use std::sync::Arc;

struct Heal {
    clock: Arc<RuntimeClock>,
    wakes: Arc<HealWakes>,
}

impl Heal {
    fn new() -> Self {
        Self {
            clock: Arc::new(RuntimeClock::new()),
            wakes: Arc::default(),
        }
    }

    /// Wakes the heal at each of `times` (seconds).
    fn wake_at(&self, times: impl IntoIterator<Item = u64>) {
        let (clock, wakes) = (self.clock.clone(), self.wakes.clone());
        let times: Vec<u64> = times.into_iter().collect();
        drop(tokio::spawn(async move {
            for at in times {
                clock.sleep_until(Millis(at * 1000)).await;
                wakes.wake(clock.now());
            }
        }));
    }

    /// Runs a heal whose attempts all fail after `takes`; the seconds each started at.
    async fn fails(&self, takes: Duration) -> Vec<u64> {
        let dropped = self.clock.now();
        let mut starts = Vec::new();
        self.wakes.forget();
        let mut plan = self.wakes.plan(&POLICY, dropped, dropped, 1);
        while let Some(next) = plan {
            let ran = self.wakes.due(&POLICY, &*self.clock, dropped, next).await;
            starts.push(self.clock.now().0 / 1000);
            self.clock.sleep_until(self.clock.now().after(takes)).await;
            plan = self
                .wakes
                .plan(&POLICY, dropped, self.clock.now(), ran.step + 1);
        }
        starts
    }
}

/// Whether a server that counts every start as a resume takes them all.
fn server_takes(starts: &[u64]) -> bool {
    let mut bucket = Bucket::full(POLICY.resume, Millis(0));
    starts
        .iter()
        .all(|at| bucket.take(POLICY.resume, Millis(at * 1000)))
}

const AT_ONCE: Duration = Duration::ZERO;

#[tokio::test(start_paused = true)]
async fn an_undisturbed_heal_keeps_the_schedule() {
    let starts = Heal::new().fails(AT_ONCE).await;
    assert_eq!(starts, [0, 2, 6, 14, 30, 62]);
}

#[tokio::test(start_paused = true)]
async fn a_wake_one_second_into_a_wait_of_sixteen_runs_the_attempt_and_restarts_the_waits() {
    let heal = Heal::new();
    heal.wake_at([15]);
    let starts = heal.fails(AT_ONCE).await;
    assert_eq!(starts[..7], [0, 2, 6, 14, 15, 17, 21]);
}

#[tokio::test(start_paused = true)]
async fn a_wake_during_an_attempt_runs_the_next_when_it_fails_and_no_second_beside_it() {
    let heal = Heal::new();
    // The second attempt runs from 12 s to 22 s.
    heal.wake_at([13, 14, 15]);
    let starts = heal.fails(Duration::from_secs(10)).await;
    assert_eq!(starts[..4], [0, 12, 22, 34]);
}

#[tokio::test(start_paused = true)]
async fn a_wake_during_the_last_attempt_is_answered_before_the_heal_gives_up() {
    // Six attempts of 1 s: the sixth runs from 67 s to 68 s.
    let undisturbed = Heal::new().fails(Duration::from_secs(1)).await;
    assert_eq!(undisturbed, [0, 3, 8, 17, 34, 67]);
    let heal = Heal::new();
    let (clock, wakes) = (heal.clock.clone(), heal.wakes.clone());
    drop(tokio::spawn(async move {
        clock.sleep_until(Millis(67_500)).await;
        wakes.wake(clock.now());
    }));
    let starts = heal.fails(Duration::from_secs(1)).await;
    assert_eq!(starts[..7], [0, 3, 8, 17, 34, 67, 68]);
}

#[tokio::test(start_paused = true)]
async fn woken_attempts_start_five_seconds_apart() {
    let heal = Heal::new();
    // Into the wait of 16 s, then into the waits after the woken attempts.
    heal.wake_at([15, 18, 19]);
    let starts = heal.fails(AT_ONCE).await;
    assert_eq!(starts[..7], [0, 2, 6, 14, 15, 17, 20]);
}

#[tokio::test(start_paused = true)]
async fn a_wake_every_two_seconds_stays_within_the_servers_rate_and_the_heal_ends() {
    for takes in [0, 1, 3] {
        let heal = Heal::new();
        heal.wake_at((1..=200).map(|n| n * 2));
        let starts = heal.fails(Duration::from_secs(takes)).await;
        assert!(server_takes(&starts), "{takes}: {starts:?}");
        assert!(starts.len() > 6, "woken attempts ran: {starts:?}");
        let last = *starts.last().unwrap();
        assert!(last < POLICY.reattach_grace.as_secs(), "{starts:?}");
    }
}

/// A link that comes back and drops again every two seconds: each drop is a heal of its own.
#[tokio::test(start_paused = true)]
async fn heals_that_succeed_and_drop_again_stay_within_the_servers_rate() {
    let heal = Heal::new();
    heal.wake_at((1..=150).map(|n| n * 2));
    let mut starts = Vec::new();
    while heal.clock.now() < Millis(300_000) {
        let dropped = heal.clock.now();
        heal.wakes.forget();
        let first = heal.wakes.plan(&POLICY, dropped, dropped, 1).unwrap();
        let _ = heal.wakes.due(&POLICY, &*heal.clock, dropped, first).await;
        starts.push(heal.clock.now().0 / 1000);
        let up_for = heal.clock.now().after(Duration::from_secs(2));
        heal.clock.sleep_until(up_for).await;
    }
    assert!(server_takes(&starts), "{starts:?}");
}

#[tokio::test(start_paused = true)]
async fn a_wake_heard_while_the_link_was_up_is_not_kept_for_a_later_heal() {
    let heal = Heal::new();
    heal.wakes.wake(heal.clock.now());
    let starts = heal.fails(AT_ONCE).await;
    assert_eq!(starts[..4], [0, 2, 6, 14]);
}

/// An attempt a network change brings forward is a resume to the server like any other.
#[tokio::test(start_paused = true)]
async fn attempts_a_network_change_brings_forward_count_towards_the_servers_rate() {
    let heal = Heal::new();
    let now = heal.clock.now();
    let plan = Planned::carried(1, now);
    for _ in 0..allowed(&POLICY) {
        heal.wakes.started_early(&POLICY, plan, now);
    }
    heal.wakes.wake(now);
    let next = heal.wakes.plan(&POLICY, now, now, 2).expect("in time");
    assert_eq!(next.at, now.after(POLICY.resume.per));
}
