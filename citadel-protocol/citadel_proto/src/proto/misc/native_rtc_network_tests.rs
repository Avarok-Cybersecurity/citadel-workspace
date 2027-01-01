use std::io;
use std::net::IpAddr;
use std::sync::atomic::{AtomicU8, Ordering};

use citadel_io::tokio;
use citadel_wire::foothold::RouteTable;

use super::*;

/// A route table that sends everything from 10.0.0.`n`.
struct From(AtomicU8);

impl RouteTable for From {
    fn source_towards(&self, _: SocketAddr) -> io::Result<IpAddr> {
        Ok(IpAddr::from([10, 0, 0, self.0.load(Ordering::SeqCst)]))
    }
    fn is_local(&self, _: IpAddr) -> bool {
        false
    }
}

fn direct() -> IcePlan {
    IcePlan {
        relays: vec![],
        relay_only: false,
    }
}

fn network() -> (Network, Arc<From>, LocalRebinder) {
    let table = Arc::new(From(AtomicU8::new(1)));
    let rebinder = LocalRebinder::over(table.clone());
    let stun = StunServers::new(["127.0.0.1:9", "127.0.0.1:10", "127.0.0.1:11"]).unwrap();
    let tls = citadel_wire::quic::secure::client_config(rustls::RootCertStore::empty()).unwrap();
    let network = Network::new(stun, Arc::new(tls), rebinder.clone());
    (network, table, rebinder)
}

fn is_told(network: &mut Network) -> bool {
    use futures::FutureExt;
    network.uprooted().now_or_never().is_some()
}

#[tokio::test]
async fn a_change_under_the_route_is_told_once_and_moves_the_end_once() {
    let (mut network, table, rebinder) = network();
    network.follows(Some("192.0.2.1:3478".parse().unwrap()));
    rebinder.rebind_local().unwrap();
    assert!(!is_told(&mut network), "nothing changed");
    assert!(network.moved_to(direct(), false).await.is_none());

    table.0.store(2, Ordering::SeqCst);
    rebinder.rebind_local().unwrap();
    assert!(is_told(&mut network));
    assert!(network.moved_to(direct(), false).await.is_some());

    // The node looks at its routes several times after a change.
    rebinder.rebind_local().unwrap();
    assert!(!is_told(&mut network), "that change is dealt with");
    assert!(network.moved_to(direct(), false).await.is_none());

    table.0.store(3, Ordering::SeqCst);
    rebinder.rebind_local().unwrap();
    assert!(is_told(&mut network), "the next change is another one");
}

#[tokio::test]
async fn a_silent_route_moves_the_end_though_the_network_looks_the_same() {
    let (mut network, _, _) = network();
    network.follows(Some("192.0.2.1:3478".parse().unwrap()));
    assert!(network.moved_to(direct(), true).await.is_some());
}
