//! Whether a machine nobody watches goes without its VPN, said once per outage in the agent's log:
//! by the tunnel at its limit or by the account's loop as the session is given up, whichever is
//! first, and by the tunnel that carries packets again.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[derive(Clone, Debug, Default)]
pub(crate) struct Protection(Arc<AtomicBool>);

impl Protection {
    /// The VPN is off and traffic goes out without it.
    /// Whether this said it, which it does once per outage.
    pub(crate) fn lost(&self) -> bool {
        let first = !self.0.swap(true, Ordering::Relaxed);
        if first {
            log::warn!(target: "citadel", "[VPN] unattended: the workspace is away; the VPN is OFF and traffic is UNPROTECTED until it is back");
        }
        first
    }

    pub(crate) fn back(&self) -> bool {
        let was_lost = self.0.swap(false, Ordering::Relaxed);
        if was_lost {
            log::warn!(target: "citadel", "[VPN] unattended: the VPN is back; traffic goes through it again");
        }
        was_lost
    }

    pub(crate) fn is_lost(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}

#[cfg(test)]
mod tests {
    use super::Protection;

    #[test]
    fn each_outage_is_said_once_whoever_sees_it_first() {
        let tunnels = Protection::default();
        let loops = tunnels.clone();
        assert!(!tunnels.back(), "nothing was lost");
        for _outage in 0..2 {
            assert!(tunnels.lost());
            assert!(!loops.lost());
            assert!(tunnels.back());
            assert!(!loops.back());
        }
    }
}
