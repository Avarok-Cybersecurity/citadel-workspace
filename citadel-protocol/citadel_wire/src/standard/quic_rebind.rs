//! Moving live QUIC client endpoints to fresh sockets after the local network changes.
//!
//! A QUIC connection survives a change of the client's address: quinn's
//! [`Endpoint::rebind`](quinn::Endpoint::rebind) swaps the endpoint's socket, every connection on
//! it sends from the new one and probes the path, and a server that allows migration (ours does,
//! see [`crate::quic`]) follows the client to its new address with no new handshake.
//!
//! Only the *client* of a QUIC connection can migrate, so only client-role endpoints are tracked.
//! A listener moved to a new address would be ignored by its peers, and an endpoint that sends
//! through this node's own TURN allocation must stay on it, so neither belongs here.
//!
//! Only an endpoint whose path lost its foothold ([`crate::foothold`]) is moved: a fresh socket is a
//! fresh port, which a NAT in front of the peer may not let in, so an endpoint the change did not
//! touch keeps its own.
//!
//! This is local only: nothing new crosses the wire, so no protocol version gates it.

use std::net::SocketAddr;

/// One endpoint moved from `from` to `to`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rebound {
    pub from: SocketAddr,
    pub to: SocketAddr,
}

/// One endpoint that could not be moved. It keeps its old socket.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RebindFailure {
    /// The endpoint's address before the attempt, if it could still be read.
    pub local: Option<SocketAddr>,
    pub error: String,
}

/// What a rebind did to each live endpoint.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RebindReport {
    pub rebound: Vec<Rebound>,
    pub failed: Vec<RebindFailure>,
}

impl RebindReport {
    /// A report of no endpoints.
    pub fn empty() -> Self {
        Self {
            rebound: Vec::new(),
            failed: Vec::new(),
        }
    }

    /// Whether every live endpoint moved.
    pub fn is_complete(&self) -> bool {
        self.failed.is_empty()
    }
}

#[cfg(not(target_family = "wasm"))]
pub use native::LiveQuicEndpoints;

#[cfg(not(target_family = "wasm"))]
mod native {
    use super::{RebindFailure, RebindReport, Rebound};
    use crate::foothold::{Foothold, Footholds};
    use crate::socket_helpers::get_udp_socket;
    use citadel_io::egress_use::{made_for, Use};
    use quinn::Endpoint;
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
    use std::sync::Arc;

    /// An endpoint, the far end of its connection, its place on this device's network, and what
    /// it is for.
    #[derive(Clone)]
    struct Tracked {
        endpoint: Endpoint,
        remote: SocketAddr,
        foothold: Arc<Foothold>,
        what: Option<Use>,
    }

    /// The client-role QUIC endpoints a node holds open. Cloning shares the set.
    ///
    /// An endpoint is dropped from the set as soon as its last connection has closed, so the
    /// set never keeps a closed endpoint's socket bound. Every read ([`Self::track`],
    /// [`Self::len`], [`Self::rebind_moved`]) also drops endpoints with no open connection.
    #[derive(Clone)]
    pub struct LiveQuicEndpoints {
        endpoints: Arc<citadel_io::Mutex<Vec<Tracked>>>,
        footholds: Footholds,
    }

    impl LiveQuicEndpoints {
        pub fn new(footholds: Footholds) -> Self {
            Self {
                footholds,
                endpoints: Arc::new(citadel_io::Mutex::new(Vec::new())),
            }
        }

        /// Tracks a client endpoint whose connection to `remote` is established, until its
        /// connections have all closed. Each socket it moves to is for `what`, as its first was.
        /// Must be called within the runtime: it spawns the wait for that.
        pub fn track(&self, endpoint: Endpoint, remote: SocketAddr, what: Option<Use>) {
            {
                let mut endpoints = self.endpoints.lock();
                prune(&mut endpoints);
                endpoints.push(Tracked {
                    endpoint: endpoint.clone(),
                    remote,
                    foothold: self.footholds.take(remote, what),
                    what,
                });
            }
            let set = Arc::downgrade(&self.endpoints);
            drop(citadel_io::tokio::spawn(async move {
                endpoint.wait_idle().await;
                drop(endpoint);
                if let Some(set) = set.upgrade() {
                    prune(&mut set.lock());
                }
            }));
        }

        /// How many tracked endpoints still have an open connection.
        pub fn len(&self) -> usize {
            let mut endpoints = self.endpoints.lock();
            prune(&mut endpoints);
            endpoints.len()
        }

        pub fn is_empty(&self) -> bool {
            self.len() == 0
        }

        /// Moves every tracked endpoint with an open connection that the OS would now send from
        /// another address to a fresh socket on the unspecified address of its family, so the OS
        /// picks the current local address.
        pub fn rebind_moved(&self) -> RebindReport {
            self.footholds.check();
            let mut report = RebindReport::empty();
            let mut endpoints = self.endpoints.lock();
            prune(&mut endpoints);
            for tracked in endpoints.iter_mut().filter(|t| t.foothold.is_lost()) {
                match made_for(tracked.what, || rebind(&tracked.endpoint)) {
                    Ok(moved) => {
                        tracked.foothold = self.footholds.take(tracked.remote, tracked.what);
                        report.rebound.push(moved);
                    }
                    Err(failure) => report.failed.push(failure),
                }
            }
            report
        }
    }

    fn prune(endpoints: &mut Vec<Tracked>) {
        endpoints.retain(|tracked| tracked.endpoint.open_connections() > 0);
    }

    fn rebind(endpoint: &Endpoint) -> Result<Rebound, RebindFailure> {
        let failed = |local: Option<SocketAddr>, error: String| RebindFailure { local, error };
        let from = endpoint
            .local_addr()
            .map_err(|err| failed(None, err.to_string()))?;
        let fresh = get_udp_socket(SocketAddr::new(unspecified_like(from.ip()), 0))
            .and_then(|socket| Ok(socket.into_std()?))
            .map_err(|err| failed(Some(from), err.to_string()))?;
        let to = fresh
            .local_addr()
            .map_err(|err| failed(Some(from), err.to_string()))?;
        endpoint
            .rebind(fresh)
            .map_err(|err| failed(Some(from), err.to_string()))?;
        log::info!(target: "citadel", "Rebound QUIC endpoint {from} -> {to}");
        Ok(Rebound { from, to })
    }

    fn unspecified_like(ip: IpAddr) -> IpAddr {
        match ip {
            IpAddr::V4(_) => IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            IpAddr::V6(_) => IpAddr::V6(Ipv6Addr::UNSPECIFIED),
        }
    }
}
