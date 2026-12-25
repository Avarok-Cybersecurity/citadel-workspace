//! The client-server IPv6 upgrade's loop on paused time, against an in-memory network whose IPv6
//! path can be held back, degraded or refuse a move (plan 18.6).

use super::{run_upgrade, Pending, UpgradePorts};
use crate::proto::link::{RuntimeClock, PRODUCTION_FAMILY_POLICY};
use citadel_io::tokio;
use citadel_link::Measure;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub(super) fn v4() -> SocketAddr {
    "203.0.113.5:12349".parse().unwrap()
}

pub(super) fn v6() -> SocketAddr {
    "[2001:db8::5]:12349".parse().unwrap()
}

pub(super) struct State {
    alive: bool,
    pub(super) current: SocketAddr,
    pub(super) heals: u64,
    /// IPv6 answers probes at all (held back or black-holed when not).
    v6_answers: bool,
    v4_rtt_ms: u64,
    pub(super) v6_rtt_ms: u64,
    migrate_ok: bool,
    moves: Vec<SocketAddr>,
    pub(super) call_holds: bool,
}

#[derive(Clone)]
pub(super) struct Net(Arc<Mutex<State>>);

impl Net {
    pub(super) fn new() -> Self {
        Net(Arc::new(Mutex::new(State {
            alive: true,
            current: v4(),
            heals: 0,
            v6_answers: true,
            v4_rtt_ms: 40,
            v6_rtt_ms: 35,
            migrate_ok: true,
            moves: Vec::new(),
            call_holds: false,
        })))
    }

    pub(super) fn with<O>(&self, f: impl FnOnce(&mut State) -> O) -> O {
        f(&mut self.0.lock().unwrap())
    }

    fn rtt(&self, addr: SocketAddr) -> Duration {
        self.with(|s| match addr == v6() {
            true => Duration::from_millis(s.v6_rtt_ms),
            false => Duration::from_millis(s.v4_rtt_ms),
        })
    }

    /// The link was cut and healed onto IPv4.
    fn heal_onto_ipv4(&self) {
        self.with(|s| {
            s.current = v4();
            s.heals += 1;
        });
    }

    pub(super) fn moves(&self) -> Vec<SocketAddr> {
        self.with(|s| s.moves.clone())
    }

    pub(super) fn current(&self) -> SocketAddr {
        self.with(|s| s.current)
    }
}

impl UpgradePorts for Net {
    fn alive(&self) -> bool {
        self.with(|s| s.alive)
    }
    fn current(&self) -> Option<SocketAddr> {
        Some(self.with(|s| s.current))
    }
    fn advertised(&self) -> Vec<SocketAddr> {
        vec![v4(), v6()]
    }
    fn heals(&self) -> u64 {
        self.with(|s| s.heals)
    }
    fn round_trip(&self, _: Duration) -> Pending<Option<Duration>> {
        let rtt = self.rtt(self.with(|s| s.current));
        Box::pin(async move { Some(rtt) })
    }
    fn probe(&self, addr: SocketAddr, _: Duration) -> Pending<Option<Measure>> {
        let answers = addr != v6() || self.with(|s| s.v6_answers);
        let (rtt, loss_permille) = (self.rtt(addr), Some(0));
        let measure = answers.then_some(Measure { rtt, loss_permille });
        Box::pin(async move { measure })
    }
    fn migrate(&self, addr: SocketAddr) -> Pending<Result<(), String>> {
        let moved = self.with(|s| {
            s.moves.push(addr);
            s.current = if s.migrate_ok { addr } else { s.current };
            s.migrate_ok
        });
        Box::pin(async move { moved.then_some(()).ok_or_else(|| "refused".to_string()) })
    }
    fn call_holds(&self) -> bool {
        self.with(|s| s.call_holds)
    }
}

const TICK: Duration = PRODUCTION_FAMILY_POLICY.sample_every;

/// Ticks of the hold-down: the production policy's ten minutes.
fn hold_ticks() -> u32 {
    (PRODUCTION_FAMILY_POLICY.bars.hold_down.as_secs() / TICK.as_secs()) as u32
}

/// A single-threaded node's session tasks are local (`spawn!`), so its ports need not be `Send`:
/// the loop runs on a `LocalSet` here as it does there.
pub(super) async fn local(test: impl std::future::Future<Output = ()>) {
    tokio::task::LocalSet::new().run_until(test).await
}

/// Lets `n` more ticks run.
pub(super) async fn ticks(n: u32) {
    tokio::time::sleep(TICK * n).await;
}

/// Starts the loop and lets the first tick fall half a tick ago, so each `ticks(n)` then ends
/// between two ticks.
pub(super) async fn started(net: &Net) -> tokio::task::JoinHandle<()> {
    let clock = Arc::new(RuntimeClock::new());
    let upgrade = run_upgrade(net.clone(), PRODUCTION_FAMILY_POLICY, clock);
    let task = tokio::task::spawn_local(upgrade);
    tokio::time::sleep(TICK / 2).await;
    task
}

/// Control: drop the call to `tick` from `run_upgrade` and nothing ever moves.
#[tokio::test(start_paused = true)]
async fn a_session_established_on_ipv4_moves_to_ipv6_once_it_answers() {
    local(async {
        let net = Net::new();
        net.with(|s| s.v6_answers = false);
        let task = started(&net).await;
        ticks(3).await;
        assert_eq!((net.moves(), net.current()), (vec![], v4()));
        net.with(|s| s.v6_answers = true);
        ticks(2).await;
        assert_eq!((net.moves(), net.current()), (vec![v6()], v6()));
        task.abort();
    })
    .await;
}

/// Control: drop the hold of a failed move and the move is retried at the next good samples.
#[tokio::test(start_paused = true)]
async fn a_failed_upgrade_keeps_ipv4_and_waits_out_the_hold_down() {
    local(async {
        let net = Net::new();
        net.with(|s| s.migrate_ok = false);
        let task = started(&net).await;
        ticks(2).await;
        assert_eq!((net.moves(), net.current()), (vec![v6()], v4()));
        ticks(hold_ticks() - 1).await;
        assert_eq!(net.moves(), vec![v6()], "retried inside the hold-down");
        ticks(2).await;
        assert_eq!(net.moves(), vec![v6(), v6()]);
        task.abort();
    })
    .await;
}

/// Control: ignore the heal count in `run_upgrade` and the healed session is never upgraded.
#[tokio::test(start_paused = true)]
async fn the_upgrade_is_tried_again_after_a_heal() {
    local(async {
        let net = Net::new();
        let task = started(&net).await;
        ticks(2).await;
        assert_eq!(net.current(), v6());
        net.heal_onto_ipv4();
        ticks(2).await;
        assert_eq!((net.moves(), net.current()), (vec![v6(), v6()], v6()));
        task.abort();
    })
    .await;
}

#[tokio::test(start_paused = true)]
async fn a_heal_keeps_the_hold_down() {
    local(async {
        let net = Net::new();
        net.with(|s| s.migrate_ok = false);
        let task = started(&net).await;
        ticks(2).await;
        net.heal_onto_ipv4();
        net.with(|s| s.migrate_ok = true);
        ticks(hold_ticks() - 1).await;
        assert_eq!(
            net.moves(),
            vec![v6()],
            "a heal let the move back inside its hold-down"
        );
        ticks(2).await;
        assert_eq!(net.current(), v6());
        task.abort();
    })
    .await;
}

#[tokio::test(start_paused = true)]
async fn a_degraded_ipv6_path_goes_back_to_ipv4_and_waits() {
    local(async {
        let net = Net::new();
        let task = started(&net).await;
        ticks(2).await;
        assert_eq!(net.current(), v6());
        net.with(|s| s.v6_rtt_ms = 200);
        ticks(3).await;
        assert_eq!((net.moves(), net.current()), (vec![v6(), v4()], v4()));
        net.with(|s| s.v6_rtt_ms = 35);
        ticks(hold_ticks() - 1).await;
        assert_eq!(
            net.moves(),
            vec![v6(), v4()],
            "flapped back inside the hold-down"
        );
        task.abort();
    })
    .await;
}

#[tokio::test(start_paused = true)]
async fn the_upgrade_stops_with_its_session() {
    local(async {
        let net = Net::new();
        net.with(|s| s.alive = false);
        let task = started(&net).await;
        ticks(1).await;
        assert!(task.is_finished());
        assert!(net.moves().is_empty());
    })
    .await;
}
