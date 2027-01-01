use super::*;
use futures::FutureExt;
use std::collections::HashMap;

const HOME: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(10, 0, 0, 2));
const VPN: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(10, 9, 0, 2));

/// A route table the test edits: a real one cannot be changed from a test.
#[derive(Default)]
struct Table {
    sources: citadel_io::Mutex<HashMap<SocketAddr, IpAddr>>,
    gone: citadel_io::Mutex<Vec<IpAddr>>,
}

impl Table {
    fn set(&self, remote: SocketAddr, source: Option<IpAddr>) {
        let mut table = self.sources.lock();
        match source {
            Some(source) => table.insert(remote, source),
            None => table.remove(&remote),
        };
    }
}

impl RouteTable for Table {
    fn source_towards(&self, remote: SocketAddr) -> io::Result<IpAddr> {
        let source = self.sources.lock().get(&remote).copied();
        source.ok_or_else(|| io::Error::from(io::ErrorKind::NetworkUnreachable))
    }

    fn is_local(&self, address: IpAddr) -> bool {
        !self.gone.lock().contains(&address)
    }
}

fn remote(last: u8) -> SocketAddr {
    SocketAddr::from(([203, 0, 113, last], 443))
}

fn from_home() -> (Arc<Table>, Footholds) {
    let table = Arc::new(Table::default());
    table.set(remote(1), Some(HOME));
    table.set(remote(2), Some(HOME));
    (table.clone(), Footholds::new(table))
}

#[test]
fn a_change_that_leaves_the_paths_address_alone_costs_it_nothing() {
    let (_table, footholds) = from_home();
    let path = footholds.take(remote(1), None);
    footholds.check();
    assert!(!path.is_lost());
    assert!(path.lost().now_or_never().is_none());
}

#[test]
fn only_the_path_the_os_would_send_from_elsewhere_is_lost() {
    let (table, footholds) = from_home();
    let (moved, stayed) = (
        footholds.take(remote(1), None),
        footholds.take(remote(2), None),
    );
    table.set(remote(1), Some(VPN));
    assert!(!moved.is_lost(), "nothing is known before the check");
    footholds.check();
    assert!(moved.lost().now_or_never().is_some());
    assert!(!stayed.is_lost());
}

#[test]
fn a_change_back_gives_the_foothold_back() {
    let (table, footholds) = from_home();
    let path = footholds.take(remote(1), None);
    table.set(remote(1), Some(VPN));
    footholds.check();
    table.set(remote(1), Some(HOME));
    footholds.check();
    assert!(!path.is_lost());
}

#[test]
fn between_two_networks_a_path_keeps_its_place() {
    let (table, footholds) = from_home();
    let path = footholds.take(remote(1), None);
    table.set(remote(1), None);
    footholds.check();
    assert!(!path.is_lost());

    let tried = footholds.take(remote(1), None);
    footholds.check();
    assert!(!tried.is_lost());
    table.set(remote(1), Some(VPN));
    footholds.check();
    assert!(tried.is_lost(), "a path tried without a route may go now");
}

#[test]
fn a_renewed_ipv6_address_moves_nothing_while_the_old_one_is_held() {
    let v6 = |last: &str| Some(format!("2001:db8:1:2::{last}").parse().unwrap());
    let (table, footholds) = from_home();
    table.set(remote(1), v6("a"));
    let path = footholds.take(remote(1), None);
    table.set(remote(1), v6("b"));
    footholds.check();
    assert!(!path.is_lost());
    table.gone.lock().extend(v6("a"));
    footholds.check();
    assert!(path.is_lost());
}

#[test]
fn every_check_that_finds_a_path_lost_says_so() {
    let (table, footholds) = from_home();
    let path = footholds.take(remote(1), None);
    let mut watch = path.watch();
    footholds.check();
    assert!(!watch.has_changed().unwrap());
    table.set(remote(1), Some(VPN));
    for _ in 0..2 {
        footholds.check();
        assert!(watch.has_changed().unwrap());
        assert!(*watch.borrow_and_update());
    }
}

#[test]
fn a_closed_path_is_forgotten() {
    let (_table, footholds) = from_home();
    drop(footholds.take(remote(1), None));
    let _open = footholds.take(remote(2), None);
    assert_eq!(footholds.held.lock().len(), 1);
}

#[test]
fn an_address_of_nobody_here_is_not_local() {
    assert!(!OsRoutes.is_local("192.0.2.1".parse().unwrap()));
}

#[test]
fn the_os_names_the_loopback_address_towards_loopback() {
    for remote in ["127.0.0.1:9", "[::1]:9"] {
        let remote: SocketAddr = remote.parse().unwrap();
        assert_eq!(OsRoutes.source_towards(remote).unwrap(), remote.ip());
        assert!(OsRoutes.is_local(remote.ip()));
    }
}

/// A tunnel is up for everything but the server's link.
struct Tunnelled;

const SERVER: Option<Use> = Some(Use::Server { cid: 1 });

impl RouteTable for Tunnelled {
    fn source_towards(&self, _remote: SocketAddr) -> io::Result<IpAddr> {
        let outside = citadel_io::egress_use::current() == SERVER;
        Ok(if outside { HOME } else { VPN })
    }

    fn is_local(&self, _address: IpAddr) -> bool {
        true
    }
}

#[test]
fn the_os_is_asked_for_what_the_path_is_for() {
    let footholds = Footholds::new(Arc::new(Tunnelled));
    let server = footholds.take(remote(1), SERVER);
    assert_eq!(server.source, Some(HOME));
    footholds.check();
    assert!(!server.is_lost(), "asked again for nobody");
    assert_eq!(
        footholds.take(remote(1), None).source,
        Some(VPN),
        "the control"
    );
}
