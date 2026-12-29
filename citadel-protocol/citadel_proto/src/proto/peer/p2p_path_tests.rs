use super::*;

fn poll_once<F: std::future::Future>(fut: std::pin::Pin<&mut F>) -> Option<F::Output> {
    let waker = futures::task::noop_waker();
    let mut cx = std::task::Context::from_waker(&waker);
    match fut.poll(&mut cx) {
        std::task::Poll::Ready(out) => Some(out),
        std::task::Poll::Pending => None,
    }
}

#[test]
fn ensure_direct_waits_for_the_campaign_and_follows_its_outcome() {
    let cell = P2pPathCell::server_relayed();
    let guard = CampaignEndGuard::start(cell.clone());
    let waiting = cell.ensure_direct();
    futures::pin_mut!(waiting);
    assert!(
        poll_once(waiting.as_mut()).is_none(),
        "relayed + upgrading must wait"
    );
    cell.set(P2pRoute::Direct);
    assert_eq!(
        poll_once(waiting.as_mut()).unwrap().unwrap(),
        P2pPath::Direct
    );

    // Lost while the campaign lives: back on the relay, a retry pending, so a new call waits.
    cell.fall_back_to_server_relay();
    assert_eq!(
        cell.status(),
        P2pPathStatus {
            path: P2pPath::ServerRelay,
            relayed_both: false,
            upgrading: true,
            closed: false,
        }
    );
    let retry = cell.ensure_direct();
    futures::pin_mut!(retry);
    assert!(poll_once(retry.as_mut()).is_none());
    // The campaign ends without a route: the waiter gets an error rather than hanging.
    drop(guard);
    assert!(poll_once(retry.as_mut()).unwrap().is_err());
}

#[test]
fn a_fall_back_with_no_live_campaign_does_not_claim_an_upgrade() {
    let cell = P2pPathCell::server_relayed();
    drop(CampaignEndGuard::start(cell.clone()));
    cell.set(P2pRoute::Direct);
    cell.fall_back_to_server_relay();
    assert!(!cell.status().upgrading);
    let fut = cell.ensure_direct();
    futures::pin_mut!(fut);
    assert!(poll_once(fut).unwrap().is_err());
}

/// A resumed link's new campaign begins while the one before it ends, and that one may still have a
/// failed attempt to report, or a retry to announce.
#[test]
fn a_replaced_campaign_says_nothing_of_the_later_ones_work() {
    let cell = P2pPathCell::server_relayed();
    let replaced = CampaignEndGuard::start(cell.clone());
    let latest = CampaignEndGuard::start(cell.clone());
    replaced.cell().stop_upgrading();
    assert!(cell.status().upgrading, "the later campaign's work goes on");
    latest.cell().stop_upgrading();
    assert!(!cell.status().upgrading, "the later campaign gave up");
    replaced.cell().resume_upgrading();
    assert!(!cell.status().upgrading, "nothing it retries is the link's");
    latest.cell().resume_upgrading();
    drop(replaced);
    assert!(cell.status().upgrading);
    drop(latest);
    assert!(!cell.status().upgrading);
}

/// The later campaign ends first: a wait on the link does not hold for the one it replaced.
#[test]
fn the_latest_campaigns_end_ends_the_wait() {
    let cell = P2pPathCell::server_relayed();
    let _replaced = CampaignEndGuard::start(cell.clone());
    drop(CampaignEndGuard::start(cell.clone()));
    assert!(!cell.status().upgrading);
}

/// The route ends while only the replaced campaign is still on its way out: whatever is claimed
/// then ends with it, as nothing else is left to say otherwise.
#[test]
fn a_route_that_ends_after_the_latest_campaign_claims_no_upgrade_for_good() {
    let cell = P2pPathCell::server_relayed();
    let replaced = CampaignEndGuard::start(cell.clone());
    let latest = CampaignEndGuard::start(cell.clone());
    cell.set(P2pRoute::Direct);
    drop(latest);
    cell.fall_back_to_server_relay();
    drop(replaced);
    assert!(
        !cell.status().upgrading,
        "no campaign is left to upgrade it"
    );
}

/// The route ends while the latest campaign is alive, whatever the one before it does.
#[test]
fn a_route_that_ends_is_upgraded_by_the_campaign_that_is_left() {
    let cell = P2pPathCell::server_relayed();
    let replaced = CampaignEndGuard::start(cell.clone());
    let latest = CampaignEndGuard::start(cell.clone());
    cell.set(P2pRoute::Direct);
    cell.fall_back_to_server_relay();
    drop(replaced);
    assert!(cell.status().upgrading, "the latest campaign still runs");
    drop(latest);
    assert!(!cell.status().upgrading);
}

#[test]
fn closing_the_connection_ends_every_wait() {
    let cell = P2pPathCell::server_relayed();
    let _guard = CampaignEndGuard::start(cell.clone());
    let fut = cell.ensure_direct();
    futures::pin_mut!(fut);
    assert!(poll_once(fut.as_mut()).is_none());
    cell.close();
    assert!(poll_once(fut.as_mut()).unwrap().is_err());
    cell.set(P2pRoute::Direct);
    assert_eq!(
        cell.get(),
        P2pPath::ServerRelay,
        "a closed connection gains no route"
    );
}

#[test]
fn path_cell_round_trips() {
    let cell = P2pPathCell::server_relayed();
    let view = cell.clone();
    assert_eq!(
        (view.get(), view.relayed_both()),
        (P2pPath::ServerRelay, false)
    );
    for (route, path, both) in [
        (P2pRoute::Direct, P2pPath::Direct, false),
        (
            P2pRoute::Turn {
                relayed_both: false,
            },
            P2pPath::Turn,
            false,
        ),
        (P2pRoute::Turn { relayed_both: true }, P2pPath::Turn, true),
    ] {
        cell.set(route);
        assert_eq!((view.get(), view.relayed_both()), (path, both));
    }
}
