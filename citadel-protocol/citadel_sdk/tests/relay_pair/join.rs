//! How a peer of a pair joins: it registers and signs in, and it links with the other.

use crate::common::half_open::PASSWORD;
use citadel_sdk::prelude::*;
use citadel_sdk::remote_ext::results::PeerConnectSuccess;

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

/// Links with `peer`, starting on the server relay, UDP off.
pub(super) async fn connect(
    conn: &CitadelClientServerConnection<StackedRatchet>,
    peer: &str,
) -> Result<PeerConnectSuccess<StackedRatchet>, NetworkError> {
    let handle = conn.propose_target(conn.cid, peer.to_string()).await?;
    let _ = handle.register_to_peer().await?;
    handle
        .connect_to_peer_custom(
            citadel_sdk::prelude::default_session_security_settings(),
            UdpMode::Disabled,
            Default::default(),
        )
        .await
}
