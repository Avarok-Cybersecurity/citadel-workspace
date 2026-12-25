//! A peer connection's datagram pair, driven over the connection's negotiation lane (native).
//!
//! The application opens the lane (listing `SettingId::DATAGRAM_PAIR` in its Hello on peer
//! channels) and hands it here with [`take`], at once, before frames for the setting are held up.
//! The decisions are `citadel_proto`'s pure `PairShell`; this is its I/O: the negotiator, the
//! seat asked of the workspace server through [`PairIo`], the seat opened and proven, handed to
//! the connection, renewed at 80% of its token's life, and closed. Nothing here ever disconnects
//! the connection: the worst outcome is no pair, and the channel keeps its other path.

mod driver;

use citadel_proto::prelude::{NativeClientConfig, PairSeat, PathPolicy};
use futures::future::BoxFuture;

/// One end's seat, as its workspace server granted it.
#[derive(Clone, Debug)]
pub struct PairGrant {
    /// The relay the seat is on: what the other end names when it asks.
    pub relay_id: String,
    /// Where the seat is; its URL is a credential and is never printed.
    pub seat: PairSeat,
    /// When the token stops admitting a session, and when to ask again by (unix seconds).
    pub expires_at: u64,
    pub renew_by: u64,
}

/// What the application does for the pair: ask its workspace server for a seat.
pub trait PairIo: Send + Sync + 'static {
    /// This end's seat of the pair with `peer_cid` under `nonce`: opening when `relay_id` is
    /// `None`, else on that relay (joining, or renewing). `None` when there is no seat to have.
    fn seat(
        &self,
        peer_cid: u64,
        nonce: String,
        relay_id: Option<String>,
    ) -> BoxFuture<'static, Option<PairGrant>>;

    /// The path policy the server advertised at connect, which alone decides whether VPN traffic
    /// may ride the pair.
    fn server_policy(&self) -> Option<PathPolicy>;
}

pub use driver::{take, PairHandle};

/// The client configuration a production seat is opened with: an edge with a WebPKI certificate,
/// verified against the system's roots.
pub async fn web_pki_client() -> std::io::Result<NativeClientConfig> {
    let roots = citadel_wire::tls::load_native_certs_async().await?;
    let config = citadel_wire::tls::create_rustls_client_config(&roots)
        .map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(NativeClientConfig::new(std::sync::Arc::new(config)))
}
