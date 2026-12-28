//! How a peer of a pair joins: it registers and signs in, and it links with the other.

use super::park::STEP_WITHIN;
use crate::common::half_open::PASSWORD;
use citadel_io::tokio;
use citadel_sdk::prelude::*;
use citadel_sdk::remote_ext::results::PeerConnectSuccess;
use std::time::Duration;

/// Registers `name` with the server at `addr` and signs it in.
pub(super) async fn sign_up(
    remote: &NodeRemote<StackedRatchet>,
    addr: std::net::SocketAddr,
    name: &str,
) -> Result<CitadelClientServerConnection<StackedRatchet>, NetworkError> {
    remote
        .register_with_defaults(
            addr,
            name,
            name,
            PASSWORD,
            CertVerification::SelfSignedAccepted,
        )
        .await?;
    remote
        .connect_with_defaults(
            AuthenticationRequest::credentialed(name.to_string(), PASSWORD),
            CertVerification::SelfSignedAccepted,
        )
        .await
}

/// Links with `peer`, starting on the server relay.
pub(super) async fn connect(
    conn: &CitadelClientServerConnection<StackedRatchet>,
    peer: &str,
    udp: UdpMode,
) -> Result<PeerConnectSuccess<StackedRatchet>, NetworkError> {
    let handle = conn.propose_target(conn.cid, peer.to_string()).await?;
    let _ = handle.register_to_peer().await?;
    handle
        .connect_to_peer_custom(
            citadel_sdk::prelude::default_session_security_settings(),
            udp,
            Default::default(),
        )
        .await
}

/// Waits until the pair's link resumes by proof: both offers were exchanged.
pub(super) async fn resumable(p2p: &PeerConnectSuccess<StackedRatchet>, me: usize) {
    let cell = p2p.channel.p2p_path_cell();
    tokio::time::timeout(STEP_WITHIN, async {
        while !cell.resumes_by_proof() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("peer {me}: the link never resumed by proof"));
}
