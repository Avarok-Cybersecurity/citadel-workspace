use str0m::net::Protocol;

use super::*;

const DTLS: &[u8] = &[23, 254, 253];
const CHECK: &[u8] = &[0, 1];

fn addr(port: u16) -> SocketAddr {
    SocketAddr::from(([10, 0, 0, 1], port))
}

fn sent(source: SocketAddr, contents: &[u8]) -> Transmit {
    Transmit {
        proto: Protocol::Udp,
        source,
        destination: addr(9),
        contents: contents.to_vec().into(),
    }
}

/// A route whose own relayed address is port 1; port 2 is its own socket.
fn with_a_relay() -> Route {
    let mut route = Route::default();
    let relayed = Candidate::relayed(addr(1), addr(2), "udp").unwrap();
    route.offered(&relayed);
    route
}

#[test]
fn the_route_is_the_pair_the_connections_own_data_went_over_last() {
    let mut route = with_a_relay();
    assert_eq!(route.kind(), None);
    route.sent(&sent(addr(1), DTLS));
    assert_eq!(route.kind(), Some(RtcRoute::Relayed { both: false }));
    // A check of another pair moves nothing.
    route.sent(&sent(addr(2), CHECK));
    assert_eq!(route.kind(), Some(RtcRoute::Relayed { both: false }));
    route.sent(&sent(addr(2), DTLS));
    assert_eq!(route.kind(), Some(RtcRoute::Direct));
    assert_eq!(route.relayed_to(), None);
}
