//! The version gate: a peer before the binding is met unbound, and only its version admits that.

use super::*;

/// A peer before the binding takes no part in the exchange: the current end does not wait for it
/// and uses the connection, unbound, whichever end it is. The peer here never answers at all.
#[tokio::test]
async fn a_peer_before_the_binding_is_used_unbound() {
    let (silent, _never) = create_streams_with_addrs().await;

    let listening = binding(OLD_END);
    let (accepted, addr) = listen(&listening).await;
    let old_dialer = citadel_wire::quic::QuicClient::new_no_verify(socket().await.0).unwrap();
    let _old = citadel_wire::quic::QuicEndpointConnector::connect_biconn(
        &old_dialer,
        addr,
        citadel_wire::quic::SELF_SIGNED_DOMAIN,
    )
    .await
    .expect("an old dialer connects");
    let accepted = accepted.await.expect("accept task");
    let unbound = tokio::time::timeout(BOUND, listening.confirm(&silent, &accepted)).await;
    assert_eq!(
        unbound.expect("no wait").map_err(|e| e.failure),
        Ok(TransportBinding::Unbound)
    );

    let (socket, addr) = socket().await;
    let old = QuicServer::new_self_signed(socket).unwrap();
    let mode = ServerMode::P2P(NativeP2PConfig::self_signed());
    let (old_listener, _) =
        crate::proto::misc::native_bind::create_listener(mode, None, Some(old), addr).unwrap();
    let accepting = tokio::spawn(accept_one(old_listener));
    let dialling = binding(OLD_END);
    let dialled = dial(&dialling, addr).await;
    let unbound = tokio::time::timeout(BOUND, dialling.confirm(&silent, &dialled)).await;
    assert_eq!(
        unbound.expect("no wait").map_err(|e| e.failure),
        Ok(TransportBinding::Unbound)
    );
    drop(accepting);
}

/// The control for the test above: what admits that connection is the peer's version, not the
/// missing certificate. A dialer held to the binding that presents no certificate is refused by
/// both ends.
#[tokio::test]
async fn a_bound_peer_that_presents_no_certificate_is_refused() {
    let (listening, dialling) = (binding(BOUND_END), binding(BOUND_END));
    let (accepted, addr) = listen(&listening).await;
    let (socket, _) = socket().await;
    let endpoint = citadel_wire::quic::QuicClient::new_no_verify(socket).unwrap();
    let (conn, tx, rx) = citadel_wire::quic::QuicEndpointConnector::connect_biconn(
        &endpoint,
        addr,
        citadel_wire::quic::SELF_SIGNED_DOMAIN,
    )
    .await
    .expect("dialled without a certificate");
    let dialled = GenericNetworkStream::P2P(tx, rx, endpoint.endpoint, Some(conn), addr);
    let accepted = accepted.await.expect("accept task");
    let outcome = confirm_both((&listening, &accepted), (&dialling, &dialled)).await;
    assert_eq!(outcome, [REFUSED; 2]);
}
