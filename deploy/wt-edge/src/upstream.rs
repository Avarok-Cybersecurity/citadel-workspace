//! The edge's dial of a workspace's WebSocket, carrying what the workspace needs to treat the
//! session like a browser's own socket: the page's `Origin` (so the workspace's cross-origin
//! check still applies), and the client's address with the edge secret that vouches for it
//! (plan D2; deploy/tenant-worker/control/http.mjs `clientAddress` is the other end). The secret
//! is this relay's own (`ID_HEADER` names which), so one relay's leak is one relay's rotation.

use std::net::IpAddr;
use std::sync::Arc;
use std::time::Duration;

use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Error as WsError;
use tokio_tungstenite::{Connector, MaybeTlsStream, WebSocketStream};

use crate::refusal::Refusal;

/// The client's address, as the edge saw it.
pub const CLIENT_ADDRESS_HEADER: &str = "x-citadel-edge-client-ip";
/// The shared secret that makes `CLIENT_ADDRESS_HEADER` believable.
pub const SECRET_HEADER: &str = "x-citadel-edge-secret";
/// Which relay this is: each relay holds a secret of its own, and the workspace checks that one.
pub const ID_HEADER: &str = "x-citadel-edge-id";

pub type Upstream = WebSocketStream<MaybeTlsStream<TcpStream>>;

pub struct Dialer {
    tls: Arc<rustls::ClientConfig>,
    id: HeaderValue,
    secret: HeaderValue,
    timeout: Duration,
}

impl Dialer {
    pub fn new(
        tls: Arc<rustls::ClientConfig>,
        id: &str,
        secret: &str,
        timeout: Duration,
    ) -> Result<Self, String> {
        let id = HeaderValue::from_str(id).map_err(|e| format!("EDGE_ID: {e}"))?;
        let mut secret = HeaderValue::from_str(secret).map_err(|e| format!("EDGE_SECRET: {e}"))?;
        secret.set_sensitive(true);
        Ok(Self {
            tls,
            id,
            secret,
            timeout,
        })
    }

    /// Opens `url` for a session from `client` opened by a page at `origin` (none for a native
    /// client). A refusal carries the workspace's own status, so the browser hears it.
    pub async fn dial(
        &self,
        url: &str,
        client: IpAddr,
        origin: Option<&str>,
    ) -> Result<Upstream, Refusal> {
        let mut request = url.into_client_request().map_err(|_| Refusal::NotRelayed)?;
        let headers = request.headers_mut();
        if let Some(origin) = origin {
            let origin =
                HeaderValue::from_str(origin).map_err(|_| Refusal::UpstreamRefused(403))?;
            headers.insert("origin", origin);
        }
        let address =
            HeaderValue::from_str(&client.to_string()).expect("an IP address is a header value");
        headers.insert(CLIENT_ADDRESS_HEADER, address);
        headers.insert(ID_HEADER, self.id.clone());
        headers.insert(SECRET_HEADER, self.secret.clone());

        let connector = Connector::Rustls(self.tls.clone());
        let dial =
            tokio_tungstenite::connect_async_tls_with_config(request, None, true, Some(connector));
        match tokio::time::timeout(self.timeout, dial).await {
            Err(_) => Err(Refusal::UpstreamUnreachable),
            Ok(Ok((stream, _response))) => Ok(stream),
            Ok(Err(WsError::Http(response))) => {
                Err(Refusal::UpstreamRefused(response.status().as_u16()))
            }
            Ok(Err(err)) => {
                log::debug!("upstream {url} unreachable: {err}");
                Err(Refusal::UpstreamUnreachable)
            }
        }
    }
}

/// The edge's client TLS: the WebPKI roots, TLS 1.3, and the hybrid X25519MLKEM768 alone: the
/// upstream is the workspace's Cloudflare edge (the SDK's `citadel_wire::pq_tls::HYBRID_ONLY`).
pub fn client_tls() -> Result<Arc<rustls::ClientConfig>, String> {
    let roots = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    let provider = crate::tls::post_quantum(&[rustls::NamedGroup::X25519MLKEM768]);
    let mut config = rustls::ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .with_root_certificates(roots)
        .with_no_client_auth();
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(Arc::new(config))
}
