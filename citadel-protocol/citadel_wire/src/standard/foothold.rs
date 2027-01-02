//! Whether a change of the local network touched a path that is in use.
//!
//! An address comes or goes for many reasons that concern no path (a container's bridge, a second
//! adapter), and moving a path costs it its place in the NATs between. So each path in use keeps a
//! [`Foothold`]: the local address the OS sent from towards its far end when it opened. After a
//! change the OS is asked again ([`Footholds::check`]): only a path it would now send from another
//! address has lost its foothold. Asking is a lookup in the OS's own route table: nothing is sent.
//!
//! With no route at all (between two networks) nothing is known, and every path keeps its place; a
//! path tried without one loses its foothold as soon as the OS names any.
//!
//! A program with a tunnel sends some of its own paths past it (`citadel_io::egress`). The OS is
//! asked with a socket made as the path's own are, for what the path is for: otherwise a tunnel
//! that comes up would take the foothold of every path outside it.

use citadel_io::egress_use::{made_for, Use};
use citadel_io::tokio::sync::watch;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Weak};

/// What the operating system knows of this device's addresses now.
pub trait RouteTable: Send + Sync {
    /// The local address it sends from towards `remote`, for what the work under way is for.
    fn source_towards(&self, remote: SocketAddr) -> io::Result<IpAddr>;
    /// Whether `address` is still one of this device's.
    fn is_local(&self, address: IpAddr) -> bool;
}

/// Whether both are IPv6 addresses in one network (/64). A device renews its private address there
/// about daily and prefers the new one at once, while the old one goes on working (RFC 8981).
fn same_v6_network(a: IpAddr, b: IpAddr) -> bool {
    match (a, b) {
        (IpAddr::V6(a), IpAddr::V6(b)) => a.segments()[..4] == b.segments()[..4],
        _ => false,
    }
}

/// The operating system's route table.
pub struct OsRoutes;

impl RouteTable for OsRoutes {
    /// Connecting a datagram socket picks its source address and sends nothing.
    fn source_towards(&self, remote: SocketAddr) -> io::Result<IpAddr> {
        let any: IpAddr = match remote {
            SocketAddr::V4(_) => std::net::Ipv4Addr::UNSPECIFIED.into(),
            SocketAddr::V6(_) => std::net::Ipv6Addr::UNSPECIFIED.into(),
        };
        let socket = citadel_io::egress::bind_std_udp((any, 0).into())?;
        socket.connect(remote)?;
        Ok(socket.local_addr()?.ip())
    }

    fn is_local(&self, address: IpAddr) -> bool {
        citadel_io::egress::bind_std_udp((address, 0).into()).is_ok()
    }
}

/// One path's place on this device's network. Dropped with the path.
pub struct Foothold {
    remote: SocketAddr,
    what: Option<Use>,
    source: Option<IpAddr>,
    lost: watch::Sender<bool>,
}

impl Foothold {
    pub fn is_lost(&self) -> bool {
        *self.lost.borrow()
    }

    /// Whether the path has lost its foothold; wakes at every check that finds it lost, not only
    /// at the first: a path that outlived one change may not outlive the next.
    pub fn watch(&self) -> watch::Receiver<bool> {
        self.lost.subscribe()
    }

    /// Resolves once the OS would send from another address than the path does; at once if it
    /// already would.
    pub async fn lost(&self) {
        // The sender lives as long as `self`, so the wait ends only when the foothold is lost.
        let _ = self.lost.subscribe().wait_for(|lost| *lost).await;
    }

    fn check(&self, routes: &dyn RouteTable) {
        made_for(self.what, || self.look(routes));
    }

    fn look(&self, routes: &dyn RouteTable) {
        if let Ok(now) = routes.source_towards(self.remote) {
            let keeps = |held| now == held || same_v6_network(now, held) && routes.is_local(held);
            let lost = !self.source.is_some_and(keeps);
            self.lost
                .send_if_modified(|was| std::mem::replace(was, lost) || lost);
        }
    }
}

/// The footholds of every path a node has in use. Clones share the set.
#[derive(Clone)]
pub struct Footholds {
    routes: Arc<dyn RouteTable>,
    held: Arc<citadel_io::Mutex<Vec<Weak<Foothold>>>>,
}

impl Footholds {
    pub fn new(routes: Arc<dyn RouteTable>) -> Self {
        Self {
            routes,
            held: Arc::default(),
        }
    }

    /// The foothold of a path to `remote`, for `what`, that opens now.
    pub fn take(&self, remote: SocketAddr, what: Option<Use>) -> Arc<Foothold> {
        let source = made_for(what, || self.routes.source_towards(remote))
            .map_err(|err| log::debug!(target: "citadel", "No local address towards {remote} is known: {err}"))
            .ok();
        let foothold = Arc::new(Foothold {
            remote,
            what,
            source,
            lost: watch::channel(false).0,
        });
        let mut held = self.held.lock();
        held.retain(|path| path.strong_count() > 0);
        held.push(Arc::downgrade(&foothold));
        foothold
    }

    /// Asks the OS again for every path in use, after the local network changed.
    pub fn check(&self) {
        let held: Vec<_> = self.held.lock().iter().filter_map(Weak::upgrade).collect();
        for foothold in held {
            foothold.check(self.routes.as_ref());
        }
    }
}

#[cfg(test)]
#[path = "foothold_tests.rs"]
mod tests;
