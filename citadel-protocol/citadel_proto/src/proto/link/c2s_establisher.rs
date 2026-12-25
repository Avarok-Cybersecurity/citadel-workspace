//! The C2S establisher's first phase, carved from `CitadelSessionManager::initiate_connection`
//! (S-C7, `ROBUST-CONNECTION-MANAGER.md` §2.2): dial the server and say where from. The later
//! phases (seal, deliver) still run inside the session; they move here as the stream swap lands
//! (lane L1 report, design gap 2).

#[cfg(not(target_family = "wasm"))]
use crate::proto::listener_advert::dial_set;
#[cfg(not(target_family = "wasm"))]
use crate::proto::misc::family_race::dial_families;
use crate::proto::misc::local_rebind::LocalRebinder;
use crate::proto::misc::platform_ops::PlatformOps;
use citadel_io::{CertVerification, NetworkError, WebSocketEndpoint};
use std::marker::PhantomData;
use std::net::SocketAddr;

/// The path a C2S dial opened: the transport, and the local address it left from.
pub(crate) struct C2sPath<T: PlatformOps> {
    pub(crate) stream: T::Stream,
    pub(crate) local_addr: SocketAddr,
}

/// Opens C2S paths for one platform.
pub(crate) struct C2sEstablisher<T: PlatformOps>(PhantomData<T>);

impl<T: PlatformOps> C2sEstablisher<T> {
    /// Dials `server` (over its WebSocket `endpoint` when the account names one), demanding of
    /// its certificate what `verification` says, and registers the transport with `rebinder`, so
    /// a QUIC client endpoint can move address later. A bare address is raced with the other
    /// addresses the server advertised (`also`), IPv6 first by its head start (plan 18.3); an
    /// endpoint's host is raced over what it resolves to.
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn open_path(
        config: &T::ClientConfig,
        verification: CertVerification,
        server: SocketAddr,
        also: &[SocketAddr],
        endpoint: Option<WebSocketEndpoint>,
        rebinder: &LocalRebinder,
        ipv6_head_start: std::time::Duration,
    ) -> Result<C2sPath<T>, NetworkError> {
        let stream = match endpoint {
            Some(endpoint) => {
                let addr = T::from_socket_addr(server);
                T::connect_endpoint(config, addr, endpoint, verification, ipv6_head_start).await
            }
            // A browser has no race to run: it dials the address it was given.
            #[cfg(target_family = "wasm")]
            None => {
                let _ = also;
                T::connect(config, T::from_socket_addr(server), verification).await
            }
            #[cfg(not(target_family = "wasm"))]
            None => {
                let addrs = dial_set(server, also);
                dial_families(&addrs, ipv6_head_start, |addr| {
                    T::connect(config, T::from_socket_addr(addr), verification)
                })
                .await
                .map(|(stream, _)| stream)
            }
        }
        .map_err(|err| NetworkError::socket(err.to_string()))?;
        T::track_client_transport(&stream, rebinder);
        let local_addr = T::local_addr(&stream)
            .map(|addr| T::to_socket_addr(&addr))
            .map_err(|err| NetworkError::generic(err.to_string()))?;
        Ok(C2sPath { stream, local_addr })
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "c2s_establisher_tests.rs"]
mod tests;
