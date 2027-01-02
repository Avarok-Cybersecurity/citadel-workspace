//! The QUIC connection of a P2P route, closed when the route ends.
//!
//! A QUIC connection closes by itself only once nothing holds it, and much holds a route's: its
//! datagram reader (which reads until it closes), its measurement, a volunteer leg, the
//! application's UDP channel. A route that only let go of it could leave it open, kept alive with
//! its socket: over a relay, with the allocation, refreshed for as long as the process ran.

use citadel_wire::exports::Connection;

/// Held by the route from its wrapping to the end of the task that carries it.
pub(crate) struct RouteConnection(Connection);

impl RouteConnection {
    pub(crate) fn new(conn: Connection) -> Self {
        Self(conn)
    }

    /// The connection, for what reads or measures the route.
    pub(crate) fn handle(&self) -> Connection {
        self.0.clone()
    }
}

impl Drop for RouteConnection {
    fn drop(&mut self) {
        self.0.close(0u32.into(), &[]);
    }
}

#[cfg(test)]
#[path = "route_connection_tests.rs"]
mod tests;
