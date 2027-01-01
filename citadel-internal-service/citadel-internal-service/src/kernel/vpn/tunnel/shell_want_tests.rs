use super::*;
use futures::future::BoxFuture;
use tokio::sync::watch;

/// A want whose path may carry VPN once the test says so.
struct Gate(watch::Receiver<bool>);

impl Carried for Gate {
    fn carried(&mut self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            let _open = self.0.wait_for(|open| *open).await;
        })
    }
}

fn gate() -> (watch::Sender<bool>, Gate) {
    let (tx, rx) = watch::channel(false);
    (tx, Gate(rx))
}

#[test]
fn a_want_is_held_for_its_server_until_the_tunnel_pauses_or_moves() {
    let mut held = HeldWant::none();
    held.take_for(5, || gate().1);
    held.keep_for(Some(5), false);
    assert_eq!(held.held(), Some(5));
    held.keep_for(Some(5), true);
    assert_eq!(held.held(), None, "paused");
    held.take_for(5, || gate().1);
    held.keep_for(Some(6), false);
    assert_eq!(held.held(), None, "another server");
    held.take_for(5, || gate().1);
    held.keep_for(None, false);
    assert_eq!(held.held(), None, "off");
}

/// A server that was away comes back on another connection, which makes its route for the tunnel.
#[test]
fn a_want_taken_again_counts_on_the_newer_connection_and_the_one_before_is_let_go_after() {
    let (older, want) = gate();
    let mut held = HeldWant::none();
    held.take_for(5, || want);
    let (newer, want) = gate();
    held.take_for(5, || {
        assert!(!older.is_closed(), "for a moment nothing was wanted");
        want
    });
    assert!(older.is_closed() && !newer.is_closed());
}

#[test]
fn with_no_ends_only_a_want_that_waits_for_its_path_is_kept() {
    let (open, want) = gate();
    let mut held = HeldWant::none();
    held.take_for(5, || want);
    held.without_ends();
    assert_eq!(held.held(), Some(5), "its path may come to carry VPN");
    open.send(true).unwrap();
    held.without_ends();
    assert_eq!(held.held(), None, "it counts on a connection that ended");
}

#[tokio::test(start_paused = true)]
async fn a_wait_for_the_path_ends_once_it_may_carry_vpn() {
    let (open, want) = gate();
    let mut held = HeldWant::none();
    held.take_for(5, || want);
    let waited = tokio::spawn(held.wait(60_000, true));
    tokio::time::sleep(Duration::from_millis(10)).await;
    assert!(!waited.is_finished());
    open.send(true).unwrap();
    tokio::time::timeout(Duration::from_millis(10), waited)
        .await
        .expect("the wait outlasted the path")
        .unwrap();
}

#[tokio::test(start_paused = true)]
async fn a_wait_for_a_lost_connection_keeps_its_delay() {
    let (open, want) = gate();
    open.send(true).unwrap();
    let mut held = HeldWant::none();
    held.take_for(5, || want);
    let waited = tokio::spawn(held.wait(1_000, false));
    tokio::time::sleep(Duration::from_millis(999)).await;
    assert!(
        !waited.is_finished(),
        "a plain retry waited less than its delay"
    );
    tokio::time::sleep(Duration::from_millis(2)).await;
    assert!(waited.is_finished());
}
