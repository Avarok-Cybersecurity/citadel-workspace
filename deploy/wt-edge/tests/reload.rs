//! The certificate is re-read on SIGHUP (`Reloader`): new connections get the new one, an open
//! session is kept, and files that cannot be used leave the old certificate in place.

mod common;

use std::net::SocketAddr;
use std::time::Duration;

use common::{
    connect, connect_with, loopback_client, scratch, settings_in, workspace, write_identity, HOST,
};
use wtransport::error::{ConnectingError, ConnectionError};
use wtransport::tls::Sha256Digest;
use wtransport::{ClientConfig, Identity};

fn pinned(hash: Sha256Digest) -> ClientConfig {
    loopback_client()
        .with_server_certificate_hashes([hash])
        .dns_resolver(common::Loopback)
        .build()
}

/// Whether a client pinned to `hash` is let in. Only a refused certificate answers no: a timeout
/// is a failure, not a "no", or "not before the reload" would pass with no edge listening.
async fn trusts(edge: SocketAddr, hash: &Sha256Digest) -> bool {
    let attempt = connect_with(pinned(hash.clone()), edge, HOST, "/probe");
    match tokio::time::timeout(Duration::from_secs(5), attempt).await {
        Ok(Ok(_)) => true,
        Ok(Err(ConnectingError::ConnectionError(ConnectionError::QuicProto(e))))
            if e.to_string().contains("invalid peer certificate") =>
        {
            false
        }
        other => panic!("the edge neither took nor refused the certificate: {other:?}"),
    }
}

fn hash_of(identity: &Identity) -> Sha256Digest {
    identity.certificate_chain().as_slice()[0].hash()
}

#[tokio::test(flavor = "current_thread")]
async fn a_reload_serves_the_new_certificate_and_keeps_open_sessions() {
    let ws = workspace().await;
    let dir = scratch();
    let settings = settings_in(&dir, ws.port, &[]);
    let old = std::fs::read_to_string(dir.join("cert.pem")).unwrap();
    let tls = citadel_wt_edge::upstream::client_tls().unwrap();
    let bound = citadel_wt_edge::bind(settings, tls).await.unwrap();
    let addr = bound.edge.local_addr().unwrap();
    let reloader = bound.edge.reloader();
    tokio::spawn(bound.edge.run());
    let open = connect(addr, HOST, "/probe").await.unwrap();

    let new = Identity::self_signed(["localhost"]).unwrap();
    write_identity(&dir, &new);
    assert!(!trusts(addr, &hash_of(&new)).await, "not before the reload");
    reloader.reload().expect("the new files are good");
    assert!(trusts(addr, &hash_of(&new)).await, "after it");
    assert_ne!(old, std::fs::read_to_string(dir.join("cert.pem")).unwrap());

    open.send_datagram(b"still here").unwrap();
    let echo = tokio::time::timeout(Duration::from_secs(5), open.receive_datagram()).await;
    assert_eq!(
        echo.expect("the open session still answers")
            .unwrap()
            .payload()
            .as_ref(),
        b"still here"
    );
}

#[tokio::test(flavor = "current_thread")]
async fn files_that_cannot_be_used_leave_the_old_certificate() {
    let ws = workspace().await;
    let dir = scratch();
    let settings = settings_in(&dir, ws.port, &[]);
    let tls = citadel_wt_edge::upstream::client_tls().unwrap();
    let bound = citadel_wt_edge::bind(settings, tls).await.unwrap();
    let addr = bound.edge.local_addr().unwrap();
    let reloader = bound.edge.reloader();
    tokio::spawn(bound.edge.run());

    let good = Identity::self_signed(["localhost"]).unwrap();
    write_identity(&dir, &good);
    reloader.reload().unwrap();
    assert!(trusts(addr, &hash_of(&good)).await);

    // A certificate whose key is another's, then a file that is no certificate at all.
    let other = Identity::self_signed(["localhost"]).unwrap();
    std::fs::write(
        dir.join("cert.pem"),
        other.certificate_chain().as_slice()[0].to_pem(),
    )
    .unwrap();
    assert!(reloader.reload().is_err(), "a mismatched key is refused");
    std::fs::write(dir.join("cert.pem"), "not a certificate").unwrap();
    assert!(reloader.reload().is_err(), "garbage is refused");
    assert!(
        trusts(addr, &hash_of(&good)).await,
        "the old certificate is still served"
    );
    let _ = connect(addr, HOST, "/probe").await.unwrap();
}

/// An edge bound dual stack, on a port no IPv4 socket holds. Not `[::]:0`: macOS gives a
/// dual-stack socket a port a 127.0.0.1 socket already holds, and that socket then gets the IPv4
/// clients' packets. The port is one an IPv4 wildcard bind was just given (so free on every IPv4
/// address and dual stack); if a 127.0.0.1 socket takes it before the edge binds it, the explicit
/// bind is refused, never shadowed, and another port is picked.
async fn dual_stack_edge(workspace_port: u16) -> citadel_wt_edge::Bound {
    for _ in 0..16 {
        let port = std::net::UdpSocket::bind("0.0.0.0:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let listen = format!("[::]:{port}");
        let settings = settings_in(&scratch(), workspace_port, &[("EDGE_LISTEN", &listen)]);
        let tls = citadel_wt_edge::upstream::client_tls().unwrap();
        match citadel_wt_edge::bind(settings, tls).await {
            Ok(bound) => return bound,
            Err(e) if e.contains("Address already in use") => continue,
            Err(e) => panic!("{e}"),
        }
    }
    panic!("every port picked was taken before the edge could bind it");
}

#[tokio::test(flavor = "current_thread")]
async fn an_ipv6_listen_address_takes_ipv4_clients_too() {
    let ws = workspace().await;
    let bound = dual_stack_edge(ws.port).await;
    let port = bound.edge.local_addr().unwrap().port();
    tokio::spawn(bound.edge.run());
    let v4 = SocketAddr::from(([127, 0, 0, 1], port));
    connect(v4, HOST, "/probe")
        .await
        .expect("IPv4 reaches a dual-stack edge");
}
