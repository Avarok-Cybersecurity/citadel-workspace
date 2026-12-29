use std::time::Duration;

use citadel_io::tokio;

use super::RouteConnection;
use crate::proto::misc::udp_internal_interface::{loopback, LinkDemux};

#[tokio::test]
async fn a_route_that_ends_closes_its_connection_though_its_datagrams_are_still_read() {
    // The demux's reader is spawned as this build spawns: on a single-threaded one, locally.
    tokio::task::LocalSet::new()
        .run_until(reader_holds_it())
        .await
}

async fn reader_holds_it() {
    let l = loopback().await;
    let (tunnels, _frames) = tokio::sync::mpsc::channel(1);
    let route = RouteConnection::new(l.client.clone());
    let _demux = LinkDemux::start(&route.handle(), tunnels);
    assert!(l.client.close_reason().is_none());
    drop(route);
    assert!(l.client.close_reason().is_some(), "still open here");
    tokio::time::timeout(Duration::from_secs(5), l.server.closed())
        .await
        .expect("the peer was not told");
}
