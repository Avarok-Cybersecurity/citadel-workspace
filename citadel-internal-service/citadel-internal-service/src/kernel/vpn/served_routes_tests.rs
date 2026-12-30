use super::*;

const PEER: u64 = 7;
const OTHER: u64 = 8;

/// How many wants are held, by a count each want shares.
fn held(count: &Arc<()>) -> usize {
    // The test's own, and the one inside each closure.
    Arc::strong_count(count) - 2
}

fn admitted(routes: &ServedRoutes<Arc<()>>, peer: u64) -> Arc<()> {
    let count = Arc::new(());
    let want = count.clone();
    routes.admitted(peer, move || want.clone());
    count
}

#[test]
fn a_want_is_held_once_for_each_peer_served_and_only_while_it_is() {
    let routes = ServedRoutes::default();
    let (peer, other) = (admitted(&routes, PEER), admitted(&routes, OTHER));
    assert_eq!((held(&peer), held(&other)), (0, 0), "admitted, not served");
    routes.keep(|p| p == PEER);
    routes.keep(|p| p == PEER);
    assert_eq!((held(&peer), held(&other)), (1, 0));
    routes.keep(|p| p == OTHER);
    assert_eq!((held(&peer), held(&other)), (0, 1));
}

#[test]
fn a_newer_connection_is_wanted_instead_of_the_one_before() {
    let routes = ServedRoutes::default();
    let before = admitted(&routes, PEER);
    routes.keep(|_| true);
    let newer = admitted(&routes, PEER);
    assert_eq!(Arc::strong_count(&before), 1, "the old one is let go");
    routes.keep(|_| true);
    assert_eq!(held(&newer), 1);
    routes.left(PEER);
    assert_eq!(Arc::strong_count(&newer), 1, "gone with its connection");
}

#[test]
fn an_exit_that_is_over_wants_nothing() {
    let routes = ServedRoutes::default();
    let peer = admitted(&routes, PEER);
    let over = routes.until_dropped();
    routes.keep(|_| true);
    assert_eq!(held(&peer), 1);
    drop(over);
    assert_eq!(held(&peer), 0);
}
