//! Which clients have a tunnel through an exit now, shared by the exit that answers their asks
//! and the host that decides by it (docs/plans/vpn/07-exit.md §7.12).

use citadel_io::time::{Duration, Instant};
use citadel_io::Mutex;
use citadel_vpn::KEEP_ALIVE;
use std::collections::HashMap;
use std::sync::Arc;

/// A client asks again every [`KEEP_ALIVE`]; one that missed this many has gone.
const MISSED: u32 = 3;

/// The clients granted, each with when it last asked.
#[derive(Clone, Debug, Default)]
pub struct OpenTunnels(Arc<Mutex<HashMap<u64, Instant>>>);

impl OpenTunnels {
    /// `cid` was granted, for the first time or again as it keeps its tunnel.
    pub(super) fn granted(&self, cid: u64) {
        let _ = self.0.lock().insert(cid, Instant::now());
    }

    pub(super) fn closed(&self, cid: u64) {
        let _ = self.0.lock().remove(&cid);
    }

    /// Whether `cid` has a tunnel through the exit now.
    pub fn has(&self, cid: u64) -> bool {
        self.asked_within(cid, KEEP_ALIVE * MISSED)
    }

    fn asked_within(&self, cid: u64, within: Duration) -> bool {
        let asked = self.0.lock().get(&cid).copied();
        asked.is_some_and(|at| at.elapsed() < within)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_client_that_stopped_asking_has_no_tunnel() {
        let open = OpenTunnels::default();
        assert!(!open.has(7));
        open.granted(7);
        assert!(open.has(7));
        assert!(!open.asked_within(7, Duration::ZERO));
        open.closed(7);
        assert!(!open.has(7));
    }
}
