//! The startup path against an operating system that refuses a port. `Refusing` replaces only the
//! refusal itself: every listener it does open is the real one, on a real loopback port.

use super::*;
use crate::listen_failure::{ListenFailure, Transport};
use citadel_internal_service_test_common as common;
use std::io::ErrorKind;

struct Refusing {
    tcp: Option<ErrorKind>,
    udp: Option<ErrorKind>,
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
        match self.udp {
            Some(kind) => Err(kind.into()),
            None => SystemListeners.udp(port, origins, certs),
        }
    }
}

async fn start(listeners: Refusing) -> Result<BrowserTransports, Box<dyn Error>> {
    let origins = OriginPolicy::parse("http://localhost:5291").expect("a valid origin list");
    // Not `:0`: `bind` serves WebTransport on the port its TCP listener got, and an ephemeral
    // port can lie in a range Windows reserves for UDP (10013), refusing the "granted" case. The
    // shared allocator hands out ports below every ephemeral range.
    let loopback = SocketAddr::from((Ipv4Addr::LOCALHOST, common::get_free_port()));
    bind(&listeners, loopback, false, origins, &BackendType::InMemory).await
}

fn listen_failure<'a>(error: &'a (dyn Error + 'static)) -> &'a ListenFailure {
    error
        .downcast_ref::<ListenFailure>()
        .unwrap_or_else(|| panic!("not a named listener failure: {error}"))
}

#[tokio::test]
async fn a_refused_webtransport_port_stops_startup_naming_udp_and_the_port() {
    let error = start(Refusing {
        tcp: None,
        udp: Some(ErrorKind::PermissionDenied),
    })
    .await
    .err()
    .expect("a refused UDP port must stop startup");
    let failure = listen_failure(error.as_ref());
    assert_eq!(failure.transport, Transport::Udp);
    assert_eq!(failure.addr.ip(), std::net::Ipv4Addr::LOCALHOST);
    assert_ne!(
        failure.addr.port(),
        0,
        "the port actually bound, not the one asked for"
    );
    let said = error.to_string();
    assert!(
        said.contains(&format!("udp port {}", failure.addr.port())),
        "{said}"
    );
    assert!(said.contains("excludedportrange protocol=udp"), "{said}");
}

#[tokio::test]
async fn a_refused_tcp_port_names_tcp() {
    let error = start(Refusing {
        tcp: Some(ErrorKind::PermissionDenied),
        udp: None,
    })
    .await
    .err()
    .expect("a refused TCP port must stop startup");
    assert_eq!(listen_failure(error.as_ref()).transport, Transport::Tcp);
    assert!(error.to_string().contains("excludedportrange protocol=tcp"));
}

#[tokio::test]
async fn both_ports_granted_starts_both_transports() {
    let started = start(Refusing {
        tcp: None,
        udp: None,
    })
    .await
    .expect("both listeners open on a free loopback port");
    assert!(started.driver.is_some());
}
