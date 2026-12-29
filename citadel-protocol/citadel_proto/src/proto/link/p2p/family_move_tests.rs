//! The pair's IPv6 upgrade loop on paused time, against an in-memory pair whose punches can be
//! closed, whose route can be lost, healed, slowed or held by a call (plan 18.6).

use super::{run_pair_upgrade, PairPorts};
use crate::proto::link::{RuntimeClock, PRODUCTION_FAMILY_POLICY};
use citadel_io::tokio;
use citadel_link::{Family, PeerOn, PeerRoute};
use std::sync::{Arc, Mutex};
use std::time::Duration;

struct State {
    closed: bool,
    on: PeerOn,
    /// A punch over each family opens: a move asked for lands there.
    ipv6_opens: bool,
    ipv4_opens: bool,
    call_holds: bool,
    rtt_ms: u64,
    asks: u32,
    held: bool,
}

#[derive(Clone)]
struct Pair(Arc<Mutex<State>>);

impl Pair {
    fn on(on: PeerOn) -> Self {
        Pair(Arc::new(Mutex::new(State {
            closed: false,
            on,
            ipv6_opens: true,
            ipv4_opens: true,
            call_holds: false,
            rtt_ms: 40,
            asks: 0,
            held: false,
        })))
    }

    fn with<O>(&self, f: impl FnOnce(&mut State) -> O) -> O {
        f(&mut self.0.lock().unwrap())
    }

    fn seen(&self) -> (u32, PeerOn) {
        self.with(|s| (s.asks, s.on))
    }
}

impl PairPorts for Pair {
    fn closed(&self) -> bool {
        self.with(|s| s.closed)
    }
    fn route(&self) -> PeerRoute {
        self.with(|s| PeerRoute {
            on: s.on,
            movable: true,
            call_holds: s.call_holds,
            relay_may_leave: true,
            ipv6_on_both: true,
            rtt: Some(Duration::from_millis(s.rtt_ms)),
            loss_permille: Some(0),
            breached: false,
        })
    }
    /// The move runs before the next tick: onto the family asked for when its punch opens.
    fn ask(&self, family: Family) {
        self.with(|s| {
            s.asks += 1;
            let opens = match family {
                Family::V6 => s.ipv6_opens,
                Family::V4 => s.ipv4_opens,
            };
            if opens {
                s.on = PeerOn::Direct(family);
            }
        });
    }
    fn publish_hold(&self, held: bool) {
        self.with(|s| s.held = held);
    }
}

const TICK: Duration = PRODUCTION_FAMILY_POLICY.sample_every;
const V4: PeerOn = PeerOn::Direct(Family::V4);
const V6: PeerOn = PeerOn::Direct(Family::V6);

fn hold_ticks() -> u32 {
    (PRODUCTION_FAMILY_POLICY.bars.hold_down.as_secs() / TICK.as_secs()) as u32
}

/// A single-threaded node's tasks are local (`spawn!`): the loop runs on a `LocalSet` here too.
async fn local(test: impl std::future::Future<Output = ()>) {
    tokio::task::LocalSet::new().run_until(test).await
}

/// Starts the loop and lets half a tick pass, so each `ticks(n)` ends between two ticks.
async fn started(pair: &Pair) -> tokio::task::JoinHandle<()> {
    let clock = Arc::new(RuntimeClock::new());
    let task = tokio::task::spawn_local(run_pair_upgrade(
        pair.clone(),
        PRODUCTION_FAMILY_POLICY,
        clock,
    ));
    tokio::time::sleep(TICK / 2).await;
    task
}

async fn ticks(n: u32) {
    tokio::time::sleep(TICK * n).await;
}

/// Control: drop the `ports.ask(family)` in `run_pair_upgrade` and the route stays on IPv4.
#[tokio::test(start_paused = true)]
async fn a_direct_route_on_ipv4_moves_onto_ipv6() {
    local(async {
        let pair = Pair::on(V4);
        let task = started(&pair).await;
        assert_eq!(pair.seen(), (0, V4), "asked before its first tick");
        ticks(1).await;
        assert_eq!(pair.seen(), (1, V6));
        ticks(3).await;
        assert_eq!(pair.seen(), (1, V6), "asked again from IPv6");
        task.abort();
    })
    .await;
}

#[tokio::test(start_paused = true)]
async fn a_failed_upgrade_keeps_ipv4_and_waits_out_the_hold_down() {
    local(async {
        let pair = Pair::on(V4);
        pair.with(|s| s.ipv6_opens = false);
        let task = started(&pair).await;
        ticks(1).await;
        assert_eq!(pair.seen(), (1, V4));
        ticks(hold_ticks() - 1).await;
        assert_eq!(pair.seen(), (1, V4), "retried inside the hold-down");
        pair.with(|s| s.ipv6_opens = true);
        ticks(2).await;
        assert_eq!(pair.seen(), (2, V6));
        task.abort();
    })
    .await;
}

/// Control: never ask again once an ask succeeded, and the healed route stays on IPv4.
#[tokio::test(start_paused = true)]
async fn the_upgrade_is_tried_again_after_a_heal() {
    local(async {
        let pair = Pair::on(V4);
        let task = started(&pair).await;
        ticks(2).await;
        assert_eq!(pair.seen(), (1, V6));
        pair.with(|s| s.on = V4); // healed back onto IPv4
        ticks(1).await;
        assert_eq!(pair.seen(), (2, V6));
        task.abort();
    })
    .await;
}

#[tokio::test(start_paused = true)]
async fn a_heal_keeps_the_hold_down() {
    local(async {
        let pair = Pair::on(V4);
        pair.with(|s| s.ipv6_opens = false);
        let task = started(&pair).await;
        ticks(1).await;
        pair.with(|s| s.on = PeerOn::Other);
        ticks(1).await;
        pair.with(|s| s.on = V4); // healed back onto IPv4
        pair.with(|s| s.ipv6_opens = true);
        ticks(hold_ticks() - 3).await;
        assert_eq!(
            pair.seen(),
            (1, V4),
            "a heal let the move back inside its hold-down"
        );
        ticks(3).await;
        assert_eq!(pair.seen(), (2, V6));
        task.abort();
    })
    .await;
}

/// Control: pass `call_holds: false` from `PairPorts::route` and the move runs during the call.
#[tokio::test(start_paused = true)]
async fn a_call_holds_the_route_until_it_ends() {
    local(async {
        let pair = Pair::on(V4);
        pair.with(|s| s.call_holds = true);
        let task = started(&pair).await;
        ticks(3).await;
        assert_eq!(pair.seen(), (0, V4), "moved during a call");
        pair.with(|s| s.call_holds = false);
        ticks(1).await;
        assert_eq!(pair.seen(), (1, V6));
        task.abort();
    })
    .await;
}

#[tokio::test(start_paused = true)]
async fn the_upgrade_stops_with_its_connection() {
    local(async {
        let pair = Pair::on(V4);
        pair.with(|s| s.closed = true);
        let task = started(&pair).await;
        ticks(1).await;
        assert!(task.is_finished());
        assert_eq!(pair.seen(), (0, V4));
    })
    .await;
}

/// Control: drop `ports.publish_hold` from `run_pair_upgrade` and the hold is never seen.
#[tokio::test(start_paused = true)]
async fn a_route_slower_on_ipv6_goes_back_and_holds() {
    local(async {
        let pair = Pair::on(V4);
        let task = started(&pair).await;
        ticks(1).await;
        assert_eq!(pair.seen(), (1, V6));
        pair.with(|s| s.rtt_ms = 200);
        ticks(1).await;
        assert_eq!(pair.seen(), (2, V4), "a slower route on IPv6 stayed");
        assert!(
            pair.with(|s| s.held),
            "IPv6 was not held after the move back"
        );
        task.abort();
    })
    .await;
}

/// A relayed pair is asked onto IPv6 on the period, never onto IPv4.
#[tokio::test(start_paused = true)]
async fn a_relayed_pair_tries_ipv6_and_never_ipv4() {
    local(async {
        let pair = Pair::on(PeerOn::Relay);
        pair.with(|s| s.ipv6_opens = false);
        let task = started(&pair).await;
        ticks(2).await;
        assert_eq!(pair.seen(), (1, PeerOn::Relay), "asked IPv4 of a relay");
        task.abort();
    })
    .await;
}
