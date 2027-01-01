//! Whether something on a connection wants VPN traffic carried (docs/plans/vpn/08-relay-and-paths.md
//! §8.3): a live fact a tunnel sets while it uses or waits on the connection, and withdraws. While
//! it holds and the route is on a relay that may not carry VPN, the connection makes its route
//! again on one of ours; once nothing wants VPN, it stops.

use citadel_io::tokio::sync::watch;
use std::sync::atomic::AtomicBool;

/// How many [`VpnWant`]s a connection's tunnels hold now (`MoveSlot::vpn_wants`), and whether
/// its peer reads the ask that makes a route again on our relays (`link::p2p::relay_remake`), and
/// whether the relay under them takes no more (`link::p2p::relay_room`).
#[derive(Debug)]
pub(crate) struct VpnWants {
    count: watch::Sender<usize>,
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    remake_read: AtomicBool,
    relay_full: AtomicBool,
}

impl Default for VpnWants {
    fn default() -> Self {
        Self {
            count: watch::Sender::new(0),
            remake_read: AtomicBool::new(false),
            relay_full: AtomicBool::new(false),
        }
    }
}

impl VpnWants {
    /// Whether anything on the connection wants VPN carried now.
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

    /// Whether the relay under the route said it takes no more. A browser asks none.
    pub(crate) fn relay_full(&self) -> bool {
        self.relay_full.load(std::sync::atomic::Ordering::Acquire)
    }

    /// Whether that is news.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn say_relay_full(&self, full: bool) -> bool {
        self.relay_full
            .swap(full, std::sync::atomic::Ordering::AcqRel)
            != full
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
#[cfg(feature = "vpn")]
pub use guard::VpnWantMover;

#[cfg(any(test, feature = "vpn"))]
mod guard {
    use super::super::p2p_path::route_changes::RouteChanges;
    use super::super::p2p_path::P2pPathCell;
    use citadel_io::tokio::sync::watch;
    use citadel_types::proto::vpn::VpnPathRefusal;
    use std::sync::{Arc, Weak};

    /// The connection a want counts on, until it is dropped or moved off it.
    struct Counted(Option<P2pPathCell>);

    impl Counted {
        fn on(cell: Option<P2pPathCell>) -> Self {
            if let Some(cell) = &cell {
                cell.move_slot().vpn_wants().add();
            }
            Self(cell)
        }

        fn changes(&self) -> Option<RouteChanges> {
            self.0.as_ref().map(P2pPathCell::route_changes)
        }
    }

    impl Drop for Counted {
        fn drop(&mut self) {
            if let Some(cell) = &self.0 {
                cell.move_slot().vpn_wants().withdraw();
            }
        }
    }

    /// Reads why VPN traffic may not take the connection's path now, if it may not.
    pub type RefusalReader = Arc<dyn Fn() -> Option<VpnPathRefusal> + Send + Sync>;

    /// A tunnel's want of VPN on one connection: held while the tunnel uses or waits on it, and
    /// withdrawn when dropped. A connection with no path of its own (the C2S channel) has no
    /// route to make again, so its want only reads.
    pub struct VpnWant {
        on: Arc<watch::Sender<Counted>>,
        moved: watch::Receiver<Counted>,
        changes: Option<RouteChanges>,
        refusal: RefusalReader,
    }

    /// Moves a [`VpnWant`] held elsewhere to a newer connection.
    #[derive(Clone)]
    pub struct VpnWantMover(Weak<watch::Sender<Counted>>);

    impl VpnWantMover {
        /// The want counts where `newer` did, and no longer where it was. `false`: nobody holds
        /// it any more.
        pub fn move_to(&self, newer: VpnWant) -> bool {
            let Some(on) = self.0.upgrade() else {
                return false;
            };
            // The one it was on is let go once this one is counted.
            let _before = on.send_replace(newer.on.send_replace(Counted(None)));
            true
        }

        /// Whether anybody still holds the want.
        pub fn is_held(&self) -> bool {
            self.0.strong_count() > 0
        }
    }

    impl VpnWant {
        pub(crate) fn new(cell: Option<P2pPathCell>, refusal: RefusalReader) -> Self {
            let counted = Counted::on(cell);
            let changes = counted.changes();
            let (on, moved) = watch::channel(counted);
            Self {
                on: Arc::new(on),
                moved,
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

        pub fn mover(&self) -> VpnWantMover {
            VpnWantMover(Arc::downgrade(&self.on))
        }

        /// Why VPN traffic may not take the connection's path now, if it may not.
        pub fn refusal(&self) -> Option<VpnPathRefusal> {
            (self.refusal)()
        }

        /// Returns once the connection's path may carry VPN traffic: at once when it may now,
        /// else when a change of path, route or gates makes it so. Never, on a connection without
        /// a path of its own that refuses, nor on one that ended, unless the want is moved.
        pub async fn carried(&mut self) {
            loop {
                if self.refusal().is_none() {
                    return;
                }
                let changed = async {
                    match self.changes.as_mut() {
                        Some(changes) => changes.changed().await,
                        None => std::future::pending().await,
                    }
                };
                citadel_io::tokio::select! {
                    open = changed => if !open {
                        self.changes = None;
                    },
                    // Its sender lives as long as this want does.
                    Ok(()) = self.moved.changed() => {
                        self.changes = self.moved.borrow_and_update().changes();
                    }
                }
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
