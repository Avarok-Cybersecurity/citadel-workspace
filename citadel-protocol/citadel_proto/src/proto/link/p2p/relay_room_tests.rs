//! The asking on paused time, on a real connection cell; only the relay's answers are played.

use super::*;
use crate::proto::peer::vpn_route_fixtures::{gates, named_turn, want_on};
use citadel_io::tokio;
use std::sync::Mutex;

struct Relay {
    cell: P2pPathCell,
    said: Arc<Mutex<RelayRoom>>,
    asked: Arc<Mutex<Vec<u64>>>,
}

impl Relay {
    /// A connection on a relay this end allocated on, which answers `said`.
    fn that(said: RelayRoom) -> Self {
        let cell = P2pPathCell::server_relayed();
        cell.set_gates(gates(true));
        named_turn(&cell);
        let relay = Self {
            cell: cell.clone(),
            said: Arc::new(Mutex::new(said)),
            asked: Arc::default(),
        };
        let (said, asked, began) = (relay.said.clone(), relay.asked.clone(), Instant::now());
        let ask = move || {
            asked.lock().unwrap().push(began.elapsed().as_secs());
            std::future::ready(*said.lock().unwrap())
        };
        tokio::task::spawn_local(run_room(cell, 7, ask, || 0.5));
        relay
    }

    fn says(&self, said: RelayRoom) {
        *self.said.lock().unwrap() = said;
    }

    fn asked(&self) -> Vec<u64> {
        self.asked.lock().unwrap().clone()
    }

    fn is_full(&self) -> bool {
        self.cell.move_slot().vpn_wants().relay_full()
    }
}

async fn local(test: impl Future<Output = ()>) {
    tokio::task::LocalSet::new().run_until(test).await
}

async fn secs(n: u64) {
    tokio::time::sleep(Duration::from_secs(n)).await;
    tokio::task::yield_now().await;
}

#[tokio::test(start_paused = true)]
async fn two_refusals_in_a_row_say_full_and_room_says_it_no_more() {
    local(async {
        let relay = Relay::that(RelayRoom::Full);
        let _want = want_on(&relay.cell);
        secs(65).await;
        assert_eq!(relay.asked(), [60]);
        assert!(!relay.is_full(), "one refusal is a moment");
        secs(10).await;
        assert_eq!(relay.asked(), [60, 70]);
        assert!(relay.is_full());
        relay.says(RelayRoom::Unsaid);
        secs(60).await;
        assert!(relay.is_full(), "silence takes nothing back");
        relay.says(RelayRoom::Takes);
        secs(60).await;
        assert!(!relay.is_full());
    })
    .await
}

#[tokio::test(start_paused = true)]
async fn a_relay_that_takes_more_or_says_nothing_is_not_full() {
    local(async {
        for said in [RelayRoom::Takes, RelayRoom::Unsaid] {
            let relay = Relay::that(said);
            let _want = want_on(&relay.cell);
            secs(3600).await;
            assert!(relay.asked().len() > 50 && !relay.is_full(), "{said:?}");
        }
    })
    .await
}

#[tokio::test(start_paused = true)]
async fn it_is_asked_only_while_a_vpn_rides_it() {
    local(async {
        let relay = Relay::that(RelayRoom::Full);
        secs(3600).await;
        assert!(relay.asked().is_empty(), "no VPN is wanted");
        let want = want_on(&relay.cell);
        secs(75).await;
        assert!(relay.is_full());
        drop(want);
        secs(1).await;
        assert!(!relay.is_full(), "it says nothing once the VPN is off");
        let asked = relay.asked().len();
        secs(3600).await;
        assert_eq!(relay.asked().len(), asked);
    })
    .await
}
