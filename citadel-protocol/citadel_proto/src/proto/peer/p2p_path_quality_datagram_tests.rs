//! A route's largest datagram, as its sampler reads it: it follows path MTU discovery, belongs
//! to one route, and an earlier route's sampler cannot overwrite it.

use crate::proto::peer::p2p_path::{P2pPathCell, P2pRoute};
use crate::proto::peer::p2p_path_quality::RouteQuality;

fn direct(cell: &P2pPathCell) -> u64 {
    let quality = RouteQuality {
        relay: Default::default(),
        rtt: None,
    };
    cell.set_attached(P2pRoute::Direct, quality);
    cell.route_epoch()
}

#[test]
fn the_route_s_datagram_follows_its_sampler_and_ends_with_the_route() {
    let cell = P2pPathCell::server_relayed();
    assert_eq!(cell.max_datagram(), None);
    let first = direct(&cell);
    assert_eq!(cell.max_datagram(), None, "unknown until read");
    cell.observe_datagram(first, Some(1200));
    cell.observe_datagram(first, Some(1452));
    assert_eq!(
        cell.max_datagram(),
        Some(1452),
        "grown by path MTU discovery"
    );
    let second = direct(&cell);
    assert_eq!(cell.max_datagram(), None, "a new route starts unknown");
    cell.observe_datagram(first, Some(9000));
    assert_eq!(
        cell.max_datagram(),
        None,
        "the old route's sampler is ignored"
    );
    cell.observe_datagram(second, Some(1252));
    assert_eq!(cell.max_datagram(), Some(1252));
}
