//! The wants of VPN an exit holds on its clients' connections (`citadel_sdk::vpn::Wants`): one for
//! each peer it serves, for as long as it does. Both ends of a tunnel want its route, so neither
//! lets go of a relay the other's traffic takes.

use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;

struct Route<W> {
    /// Makes a want on the peer's connection.
    want: Box<dyn Fn() -> W + Send>,
    held: Option<W>,
}

/// Each peer admitted to the exit, shared by its clones.
pub(super) struct ServedRoutes<W>(Arc<Mutex<HashMap<u64, Route<W>>>>);

impl<W> Clone for ServedRoutes<W> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

impl<W> Default for ServedRoutes<W> {
    fn default() -> Self {
        Self(Arc::default())
    }
}

impl<W> ServedRoutes<W> {
    /// `peer` is admitted on a connection `want` makes a want of; one on an earlier is withdrawn.
    pub(super) fn admitted(&self, peer: u64, want: impl Fn() -> W + Send + 'static) {
        let want = Box::new(want);
        drop(self.0.lock().insert(peer, Route { want, held: None }));
    }

    pub(super) fn left(&self, peer: u64) {
        drop(self.0.lock().remove(&peer));
    }

    /// Holds a want for each peer that `serves`, and none for any other.
    pub(super) fn keep(&self, serves: impl Fn(u64) -> bool) {
        for (peer, route) in self.0.lock().iter_mut() {
            match serves(*peer) {
                true => {
                    let _ = route.held.get_or_insert_with(&route.want);
                }
                false => route.held = None,
            }
        }
    }

    /// Withdraws every want once what is returned is dropped.
    pub(super) fn until_dropped(&self) -> Withdrawn<W> {
        Withdrawn(self.clone())
    }
}

pub(super) struct Withdrawn<W>(ServedRoutes<W>);

impl<W> Drop for Withdrawn<W> {
    fn drop(&mut self) {
        self.0.keep(|_| false);
    }
}

#[cfg(test)]
#[path = "served_routes_tests.rs"]
mod tests;
