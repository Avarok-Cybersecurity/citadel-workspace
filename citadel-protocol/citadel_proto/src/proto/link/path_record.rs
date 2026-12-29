//! Where a session's stream runs now, and how many times its client healed: what the IPv6
//! upgrade (`family_upgrade`) reads each tick. Written where a stream starts running
//! (`swap::run_links`, `swap_cut`) and where a heal reports itself (`reattach::heal::report`).

use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Default)]
pub(crate) struct PathRecord {
    on: citadel_io::Mutex<Option<SocketAddr>>,
    heals: AtomicU64,
}

impl PathRecord {
    /// The session's stream now runs to `addr`; `None` when its transport could not say.
    pub(crate) fn ran_on(&self, addr: Option<SocketAddr>) {
        *self.on.lock() = addr;
    }

    /// Read by the IPv6 upgrade, which a browser does not run.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn on(&self) -> Option<SocketAddr> {
        *self.on.lock()
    }

    pub(crate) fn healed(&self) {
        let _ = self.heals.fetch_add(1, Ordering::SeqCst);
    }

    /// Read by the IPv6 upgrade, which a browser does not run.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn heals(&self) -> u64 {
        self.heals.load(Ordering::SeqCst)
    }
}
