//! Whether something on a connection wants VPN traffic carried (docs/plans/vpn/08-relay-and-paths.md
//! §8.3): a live fact a tunnel sets while it uses or waits on the connection, and withdraws. While
//! it holds and the route is on a relay that may not carry VPN, the connection makes its route
//! again on one of ours; once nothing wants VPN, it stops.

use citadel_io::tokio::sync::watch;
use std::sync::atomic::AtomicBool;

/// How many [`VpnWant`]s a connection's tunnels hold now (`MoveSlot::vpn_wants`), and whether
/// its peer reads the ask that makes a route again on our relays (`link::p2p::relay_remake`).
#[derive(Debug)]
pub(crate) struct VpnWants {
    #[cfg_attr(all(target_family = "wasm", not(feature = "vpn")), expect(dead_code))]
    count: watch::Sender<usize>,
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    remake_read: AtomicBool,
}

impl Default for VpnWants {
    fn default() -> Self {
        Self {
            count: watch::Sender::new(0),
            remake_read: AtomicBool::new(false),
        }
    }
}

impl VpnWants {
    /// Whether anything on the connection wants VPN carried now.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn wanted(&self) -> bool {
        *self.count.borrow() > 0
    }

    /// The count as it changes: what a loop waiting on the want wakes on.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn subscribe(&self) -> watch::Receiver<usize> {
        self.count.subscribe()
    }

    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn set_remake_read(&self, both: bool) {
        self.remake_read
            .store(both, std::sync::atomic::Ordering::Release);
    }

    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn remake_read(&self) -> bool {
        self.remake_read.load(std::sync::atomic::Ordering::Acquire)
    }

    #[cfg(any(test, feature = "vpn"))]
    fn add(&self) {
        self.count.send_modify(|n| *n += 1);
    }

    #[cfg(any(test, feature = "vpn"))]
    fn withdraw(&self) {
        self.count.send_modify(|n| *n = n.saturating_sub(1));
    }
}

#[cfg(any(test, feature = "vpn"))]
pub use guard::VpnWant;

#[cfg(any(test, feature = "vpn"))]
mod guard {
    use super::super::p2p_path::route_changes::RouteChanges;
    use super::super::p2p_path::P2pPathCell;
    use citadel_types::proto::vpn::VpnPathRefusal;
    use std::sync::Arc;

    /// Reads why VPN traffic may not take the connection's path now, if it may not.
    pub type RefusalReader = Arc<dyn Fn() -> Option<VpnPathRefusal> + Send + Sync>;

    /// A tunnel's want of VPN on one connection: held while the tunnel uses or waits on it, and
    /// withdrawn when dropped. A connection with no path of its own (the C2S channel) has no
    /// route to make again, so its want only reads.
    pub struct VpnWant {
        cell: Option<P2pPathCell>,
        changes: Option<RouteChanges>,
        refusal: RefusalReader,
    }

    impl VpnWant {
        pub(crate) fn new(cell: Option<P2pPathCell>, refusal: RefusalReader) -> Self {
            if let Some(cell) = &cell {
                cell.move_slot().vpn_wants().add();
            }
            let changes = cell.as_ref().map(P2pPathCell::route_changes);
            Self {
                cell,
                changes,
                refusal,
            }
        }

        /// The same want, its refusal read by `refusal` instead: for ends that move to newer
        /// channels of the same connection under a running tunnel (`citadel_sdk::vpn::heal`).
        pub fn reading(mut self, refusal: RefusalReader) -> Self {
            self.refusal = refusal;
            self
        }

        /// Why VPN traffic may not take the connection's path now, if it may not.
        pub fn refusal(&self) -> Option<VpnPathRefusal> {
            (self.refusal)()
        }

        /// Returns once the connection's path may carry VPN traffic: at once when it may now,
        /// else when a change of path, route or gates makes it so. Never, on a connection without
        /// a path of its own that refuses.
        pub async fn carried(&mut self) {
            loop {
                if self.refusal().is_none() {
                    return;
                }
                let open = match self.changes.as_mut() {
                    Some(changes) => changes.changed().await,
                    None => false,
                };
                if !open {
                    std::future::pending::<()>().await
                }
            }
        }
    }

    impl Drop for VpnWant {
        fn drop(&mut self) {
            if let Some(cell) = &self.cell {
                cell.move_slot().vpn_wants().withdraw();
            }
        }
    }

    impl std::fmt::Debug for VpnWant {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.debug_struct("VpnWant")
                .field("refusal", &self.refusal())
                .finish()
        }
    }
}

#[cfg(test)]
#[path = "vpn_want_tests.rs"]
mod tests;
