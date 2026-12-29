//! Where a Migrate's new path comes from: a seam, so the migrate itself names no transport. The
//! migrate asks a [`PathDialer`] for a stream to the session's server and does the rest (the
//! resume, its answer and the cutover) the same way whatever carries it. [`C2sPathDialer`] dials
//! the way the session's first path was dialled, to the address and endpoint a request names; a
//! transport the platform does not dial that way is a dialer of its own: [`WebTransportPathDialer`]
//! for one stream of a WebTransport session (a relay's edge, or the server's own).

use super::{C2sEstablisher, C2sPath};
use crate::macros::FutureRequirements;
use crate::proto::misc::local_rebind::LocalRebinder;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session_migrate::WebTransportPath;
use citadel_io::{CertVerification, NetworkError, WebSocketEndpoint};
use std::net::SocketAddr;
use std::pin::Pin;

/// A dial under way: `Send` where the session's tasks are.
pub(crate) type Dialing<T> = Pin<
    Box<
        dyn FutureRequirements<
            Output = Result<<T as citadel_io::ProtocolIO>::Stream, NetworkError>,
        >,
    >,
>;

/// Opens one new path to a session's server.
pub(crate) trait PathDialer<T: PlatformOps>: Send + Sync {
    /// What the path is, for logs.
    fn describe(&self) -> String;
    fn dial(&self) -> Dialing<T>;
}

/// A path dialled as the session's first was: over the platform's transport, demanding of the
/// server's certificate what the session demanded.
pub(crate) struct C2sPathDialer<T: PlatformOps> {
    pub(crate) config: T::ClientConfig,
    pub(crate) verification: CertVerification,
    pub(crate) addr: SocketAddr,
    /// Raced beside a bare `addr`: what its server advertised (`proto::listener_advert`).
    pub(crate) also: Vec<SocketAddr>,
    pub(crate) endpoint: Option<WebSocketEndpoint>,
    pub(crate) rebinder: LocalRebinder,
    pub(crate) ipv6_head_start: std::time::Duration,
}

impl<T: PlatformOps> PathDialer<T> for C2sPathDialer<T> {
    fn describe(&self) -> String {
        match &self.endpoint {
            Some(endpoint) => format!("{endpoint} ({})", self.addr),
            None => self.addr.to_string(),
        }
    }

    fn dial(&self) -> Dialing<T> {
        let (config, verification) = (self.config.clone(), self.verification);
        let (addr, endpoint, rebinder) = (self.addr, self.endpoint.clone(), self.rebinder.clone());
        let also = self.also.clone();
        let head_start = self.ipv6_head_start;
        Box::pin(async move {
            let opened = C2sEstablisher::<T>::open_path(
                &config,
                verification,
                addr,
                &also,
                endpoint,
                &rebinder,
                head_start,
            );
            opened.await.map(|C2sPath { stream, .. }| stream)
        })
    }
}

/// One stream of a WebTransport session at `path`, as the platform dials it
/// ([`PlatformOps::dial_webtransport`]).
pub(crate) struct WebTransportPathDialer<T: PlatformOps> {
    pub(crate) config: T::ClientConfig,
    pub(crate) verification: CertVerification,
    pub(crate) path: WebTransportPath,
}

impl<T: PlatformOps> PathDialer<T> for WebTransportPathDialer<T> {
    fn describe(&self) -> String {
        format!("WebTransport {}", self.path.endpoint)
    }

    fn dial(&self) -> Dialing<T> {
        let (config, verification, path) =
            (self.config.clone(), self.verification, self.path.clone());
        Box::pin(async move {
            T::dial_webtransport(&config, path, verification)
                .await
                .map_err(|err| NetworkError::socket(err.to_string()))
        })
    }
}
