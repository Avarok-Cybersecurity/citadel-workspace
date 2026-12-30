use std::sync::Arc;

use super::super::scripted_end::{scripted, Scripted};
use super::*;
use crate::proto::traffic::{NodeTraffic, PathBytes};
use citadel_io::tokio;

const RELAY_ONLY: bool = true;
const ANY: bool = false;
const PATIENCE: Duration = Duration::from_secs(1);
const RELAYED: P2pRoute = P2pRoute::Turn {
    relayed_both: false,
};

fn unknown() -> io::Result<RtcRoute> {
    Err(io::Error::other("no stats"))
}

fn watch(on: P2pRoute, relay_only: bool, says: Vec<io::Result<RtcRoute>>) -> RouteWatch<Scripted> {
    RouteWatch {
        end: scripted(says, None),
        relay_only,
        meter: RouteMeter::new(Arc::new(PathBytes::default()), NodeTraffic::default(), on),
        on,
    }
}

#[tokio::test]
async fn a_route_that_leaves_its_relay_says_so_once_and_names_no_relay() {
    let direct = || Ok(RtcRoute::Direct);
    let still = Ok(RtcRoute::Relayed { both: false });
    let mut watch = watch(RELAYED, ANY, vec![still, direct(), direct()]);
    assert_eq!(watch.moved(PATIENCE).await.unwrap(), None);
    let moved = watch.moved(PATIENCE).await.unwrap();
    assert_eq!(moved, Some((P2pRoute::Direct, RelayChoice::default())));
    assert_eq!(watch.moved(PATIENCE).await.unwrap(), None);
}

#[tokio::test]
async fn a_route_that_moves_onto_a_relay_names_it() {
    let mut watch = watch(
        P2pRoute::Direct,
        ANY,
        vec![Ok(RtcRoute::Relayed { both: true })],
    );
    let (on, relay) = watch.moved(PATIENCE).await.unwrap().unwrap();
    assert_eq!(on, P2pRoute::Turn { relayed_both: true });
    assert!(relay.relay.is_some());
}

#[tokio::test]
async fn a_route_its_end_cannot_tell_is_where_it_was() {
    let mut watch = watch(RELAYED, ANY, vec![unknown()]);
    assert_eq!(watch.moved(PATIENCE).await.unwrap(), None);
    assert_eq!(watch.on, RELAYED);
}

#[tokio::test]
async fn a_direct_route_is_refused_when_only_a_relay_was_allowed() {
    let mut watch = watch(RELAYED, RELAY_ONLY, vec![Ok(RtcRoute::Direct)]);
    let refused = watch.moved(PATIENCE).await.unwrap_err();
    assert_eq!(refused.kind(), io::ErrorKind::PermissionDenied);
}
