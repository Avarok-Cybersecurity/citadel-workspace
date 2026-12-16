//! The startup path against an operating system that refuses a port. `Refusing` replaces only the
//! refusal itself: every listener it does open is the real one, on a real loopback port.

use super::*;
use crate::listen_failure::{ListenFailure, Transport};
use std::io::ErrorKind;
use std::sync::Mutex;

/// Refuses TCP with `tcp`, and the first `udp_refusals` UDP binds with `udp`; records every UDP
/// port asked for, the one granted included.
struct Refusing {
    tcp: Option<ErrorKind>,
    udp: ErrorKind,
    udp_refusals: usize,
    asked: Mutex<Vec<u16>>,
}

impl Refusing {
    fn new(tcp: Option<ErrorKind>, udp: ErrorKind, udp_refusals: usize) -> Self {
        Self {
            tcp,
            udp,
            udp_refusals,
            asked: Mutex::new(Vec::new()),
        }
    }

    fn asked(&self) -> Vec<u16> {
        self.asked.lock().expect("not poisoned").clone()
    }
}

impl Listeners for Refusing {
    async fn tcp(
        &self,
        bind: SocketAddr,
        origins: OriginPolicy,
        bridge: Option<LegacyWssBridge>,
    ) -> std::io::Result<WebSocketInterface> {
        match self.tcp {
            Some(kind) => Err(kind.into()),
            None => SystemListeners.tcp(bind, origins, bridge).await,
        }
    }

    fn udp(
        &self,
        port: u16,
        origins: OriginPolicy,
        certs: watch::Receiver<ServedCerts>,
    ) -> std::io::Result<WebTransportInterface> {
        let mut asked = self.asked.lock().expect("not poisoned");
        asked.push(port);
        if asked.len() <= self.udp_refusals {
            return Err(self.udp.into());
        }
        SystemListeners.udp(port, origins, certs)
    }
}

async fn start(
    listeners: &Refusing,
    backend: &BackendType,
) -> Result<BrowserTransports, Box<dyn Error>> {
    let origins = OriginPolicy::parse("http://localhost:5291").expect("a valid origin list");
    let loopback: SocketAddr = "127.0.0.1:0".parse().expect("an address");
    bind(listeners, loopback, false, origins, backend).await
}

fn listen_failure<'a>(error: &'a (dyn Error + 'static)) -> &'a ListenFailure {
    error
        .downcast_ref::<ListenFailure>()
        .unwrap_or_else(|| panic!("not a named listener failure: {error}"))
}

/// A scratch data directory, so the link is written where the menu bar reads it.
fn data_dir() -> (tempfile::TempDir, BackendType) {
    let dir = tempfile::tempdir().expect("a scratch directory");
    let backend = BackendType::Filesystem(dir.path().to_string_lossy().into_owned());
    (dir, backend)
}

/// The port the link the menu bar hands out names.
fn link_port(backend: &BackendType) -> u16 {
    let path = link_file(backend).expect("a filesystem backend has a link file");
    let link = std::fs::read_to_string(path).expect("the link was written");
    let (port, hash) = link.trim_end().split_once('.').expect("<port>.<hash>");
    assert_eq!(hash.len(), 64, "{link}");
    port.parse().expect("a port")
}

#[tokio::test]
async fn a_refused_webtransport_port_falls_back_and_the_link_carries_the_port_bound() {
    for kind in [ErrorKind::PermissionDenied, ErrorKind::AddrInUse] {
        let (_dir, backend) = data_dir();
        let listeners = Refusing::new(None, kind, 1);
        let started = start(&listeners, &backend).await.unwrap_or_else(|e| {
            panic!("{kind:?} on the first UDP port must not stop startup: {e}")
        });
        assert!(started.driver.is_some());
        let asked = listeners.asked();
        let tcp_port = asked[0];
        let candidates = wt_port::candidates(tcp_port);
        let bound = *asked.last().expect("a port was granted");
        assert!(asked.len() >= 2, "{kind:?}: {asked:?}");
        assert_eq!(
            asked[..],
            candidates[..asked.len()],
            "{kind:?}: tried in order"
        );
        assert_ne!(bound, tcp_port, "{kind:?}");
        assert_eq!(
            link_port(&backend),
            bound,
            "{kind:?}: the link names the port bound"
        );
    }
}

#[tokio::test]
async fn webtransport_on_the_tcp_ports_number_when_it_is_granted() {
    let (_dir, backend) = data_dir();
    let listeners = Refusing::new(None, ErrorKind::PermissionDenied, 0);
    let started = start(&listeners, &backend)
        .await
        .expect("both listeners open on a free loopback port");
    assert!(started.driver.is_some());
    let asked = listeners.asked();
    assert_eq!(asked.len(), 1, "{asked:?}");
    assert_eq!(link_port(&backend), asked[0]);
}

#[tokio::test]
async fn every_candidate_refused_stops_startup_naming_udp_and_each_port() {
    let listeners = Refusing::new(None, ErrorKind::PermissionDenied, usize::MAX);
    let error = start(&listeners, &BackendType::InMemory)
        .await
        .err()
        .expect("every UDP port refused must stop startup");
    let asked = listeners.asked();
    let candidates = wt_port::candidates(asked[0]);
    assert_eq!(
        asked[..],
        candidates[..],
        "every candidate tried, once, in order"
    );
    let failure = listen_failure(error.as_ref());
    assert_eq!(failure.transport, Transport::Udp);
    assert_eq!(failure.addr.ip(), std::net::Ipv4Addr::LOCALHOST);
    let last = candidates.len() - 1;
    assert_eq!(failure.addr.port(), candidates[last]);
    assert_eq!(failure.refused_first[..], candidates[..last]);
    let said = error.to_string();
    assert!(
        said.contains(&format!("udp port {}", failure.addr.port())),
        "{said}"
    );
    assert!(said.contains(&candidates[0].to_string()), "{said}");
    assert!(said.contains("excludedportrange protocol=udp"), "{said}");
}

#[tokio::test]
async fn a_failure_that_is_not_about_the_port_tries_no_other() {
    let listeners = Refusing::new(None, ErrorKind::AddrNotAvailable, 1);
    let error = start(&listeners, &BackendType::InMemory)
        .await
        .err()
        .expect("a failure another port would not fix stops startup");
    assert_eq!(listeners.asked().len(), 1);
    assert_eq!(listen_failure(error.as_ref()).transport, Transport::Udp);
}

#[tokio::test]
async fn a_refused_tcp_port_names_tcp() {
    let listeners = Refusing::new(
        Some(ErrorKind::PermissionDenied),
        ErrorKind::PermissionDenied,
        0,
    );
    let error = start(&listeners, &BackendType::InMemory)
        .await
        .err()
        .expect("a refused TCP port must stop startup");
    assert_eq!(listen_failure(error.as_ref()).transport, Transport::Tcp);
    assert!(error.to_string().contains("excludedportrange protocol=tcp"));
    assert!(
        listeners.asked().is_empty(),
        "no UDP port is tried without TCP"
    );
}
