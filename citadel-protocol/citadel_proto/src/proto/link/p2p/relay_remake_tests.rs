//! The remake loop on paused time, on a real connection cell: the want is a real `VpnWant`, the
//! route's owner and gates are the cell's, and only the move the ask starts is played here (an
//! attach onto our relay when ours opens, nothing when it does not).

use super::{run_remake, CellPorts};
use crate::proto::link::{RuntimeClock, PRODUCTION_LINK_POLICY};
use crate::proto::peer::p2p_move_ipv6::MoveAsk;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::peer::p2p_release::PathHold;
use crate::proto::peer::vpn_route_fixtures::{attach_turn, gates, on_turn, want_on};
use citadel_io::tokio;
use citadel_types::proto::RelayClass::{self, Ours, ThirdParty};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::Instant;

pub(super) const BACKOFF: citadel_link::Backoff = PRODUCTION_LINK_POLICY.relay_remake;
pub(super) const HOUR: Duration = Duration::from_secs(3600);

/// A connection whose moves the test plays: each ask is recorded, and lands on our relay when
/// `ours_opens`.
struct Pair {
    cell: P2pPathCell,
    ours_opens: Arc<AtomicBool>,
    asks: Arc<Mutex<Vec<Instant>>>,
}

impl Pair {
    fn asks(&self) -> usize {
        self.asks.lock().unwrap().len()
    }

    fn owner(&self) -> Option<RelayClass> {
        self.cell.relay_owner()
    }
}

/// Starts the loop and the played moves on a TURN route of `owner`'s, under the admin's switch.
fn started(owner: RelayClass, switch_on: bool) -> Pair {
    let cell = on_turn(Some(owner), gates(switch_on));
    cell.move_slot().enable_moves();
    cell.move_slot().vpn_wants().set_remake_read(true);
    let pair = Pair {
        cell: cell.clone(),
        ours_opens: Arc::new(AtomicBool::new(false)),
        asks: Arc::default(),
    };
    let (opens, asks, mover) = (pair.ours_opens.clone(), pair.asks.clone(), cell.clone());
    tokio::task::spawn_local(async move {
        loop {
            mover.move_slot().asked().await;
            assert_eq!(mover.move_slot().take_ask(), Some(MoveAsk::OurRelay));
            asks.lock().unwrap().push(Instant::now());
            if opens.load(Ordering::Acquire) {
                attach_turn(&mover, Some(Ours));
            }
        }
    });
    let clock = Arc::new(RuntimeClock::new());
    tokio::task::spawn_local(run_remake(CellPorts::of(&cell), BACKOFF, clock));
    pair
}

/// A single-threaded node's tasks are local (`spawn!`): the loop runs on a `LocalSet` here too.
pub(super) async fn local(test: impl std::future::Future<Output = ()>) {
    tokio::task::LocalSet::new().run_until(test).await
}

pub(super) async fn after(span: Duration) {
    tokio::time::sleep(span).await
}

pub(super) const MOMENT: Duration = Duration::from_millis(10);

/// Control: stop the loop (`carry` and `run_remake` return at once) and no ask is made.
#[tokio::test(start_paused = true)]
async fn on_cloudflare_with_vpn_wanted_it_retries_until_ours_then_vpn_flows() {
    local(async {
        let pair = started(ThirdParty, true);
        let mut want = want_on(&pair.cell);
        assert!(
            want.refusal().is_some(),
            "VPN may not cross Cloudflare's relay"
        );
        after(BACKOFF.wait(0) + MOMENT).await;
        assert_eq!(pair.asks(), 1);
        after(BACKOFF.wait(1)).await;
        assert_eq!((pair.asks(), pair.owner()), (2, Some(ThirdParty)));
        pair.ours_opens.store(true, Ordering::Release);
        after(BACKOFF.wait(2)).await;
        assert_eq!((pair.asks(), pair.owner()), (3, Some(Ours)));
        tokio::time::timeout(MOMENT, want.carried())
            .await
            .expect("VPN flows once the route is ours");
        assert_eq!(want.refusal(), None);
        after(HOUR).await;
        assert_eq!(pair.asks(), 3, "asked again from our relay");
    })
    .await;
}

/// The loop is alive throughout: a want taken at the end is asked for.
#[tokio::test(start_paused = true)]
async fn with_no_vpn_wanted_nothing_is_attempted() {
    local(async {
        let pair = started(ThirdParty, true);
        after(2 * HOUR).await;
        assert_eq!(pair.asks(), 0);
        let _want = want_on(&pair.cell);
        after(BACKOFF.wait(0) + MOMENT).await;
        assert_eq!(pair.asks(), 1, "the loop was alive");
    })
    .await;
}

/// Control: ask every `first_wait` instead of `wait(failures)` and the gaps stop growing.
#[tokio::test(start_paused = true)]
async fn when_ours_keeps_failing_it_backs_off_and_keeps_the_cloudflare_route() {
    local(async {
        let pair = started(ThirdParty, true);
        let began = Instant::now();
        let _want = want_on(&pair.cell);
        after(2 * HOUR).await;
        let asks = pair.asks.lock().unwrap().clone();
        let gaps: Vec<Duration> = std::iter::once(began)
            .chain(asks.iter().copied())
            .zip(asks.iter().copied())
            .map(|(before, at)| at - before)
            .collect();
        let expected: Vec<Duration> = (0..gaps.len() as u32).map(|n| BACKOFF.wait(n)).collect();
        assert!(gaps.len() >= 6, "{gaps:?}");
        assert_eq!(gaps, expected);
        assert_eq!(
            (pair.cell.get(), pair.owner()),
            (P2pPath::Turn, Some(ThirdParty))
        );
    })
    .await;
}

#[tokio::test(start_paused = true)]
async fn a_withdrawn_want_stops_the_attempts() {
    local(async {
        let pair = started(ThirdParty, true);
        let want = want_on(&pair.cell);
        after(BACKOFF.wait(0) + MOMENT).await;
        assert_eq!(pair.asks(), 1);
        drop(want);
        after(2 * HOUR).await;
        assert_eq!(pair.asks(), 1);
    })
    .await;
}

/// The remake waits while a call holds the route, and goes once it lets go.
#[tokio::test(start_paused = true)]
async fn a_call_holding_the_route_is_waited_for() {
    local(async {
        let pair = started(ThirdParty, true);
        let hold = PathHold::new(pair.cell.release_slot().clone());
        let _want = want_on(&pair.cell);
        after(2 * HOUR).await;
        assert_eq!(pair.asks(), 0, "moved under a call");
        drop(hold);
        after(BACKOFF.first_wait + BACKOFF.wait(0) + MOMENT).await;
        assert_eq!(pair.asks(), 1);
    })
    .await;
}

/// Neither a closed rule with no route at hand that would carry VPN nor a route already ours is
/// moved: there is nowhere to go from the one, and the other could only be lost.
#[tokio::test(start_paused = true)]
async fn a_closed_rule_or_a_route_on_ours_is_left_alone() {
    local(async {
        let closed = started(ThirdParty, false);
        let ours = started(Ours, true);
        let _wants = (want_on(&closed.cell), want_on(&ours.cell));
        after(2 * HOUR).await;
        assert_eq!((closed.asks(), ours.asks()), (0, 0));
        assert_eq!(ours.owner(), Some(Ours));
    })
    .await;
}
