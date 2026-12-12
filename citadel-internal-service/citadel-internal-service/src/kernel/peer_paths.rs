//! Each live peer connection's path cell, for decisions that depend on the path it is on now:
//! whether a call may start (requests/media/path_gate.rs) and how many bytes rode TURN
//! (telemetry/turn_ledger). Registered once per connection, where it comes up, on both the
//! dialling and the accepting side; a session's go when it ends.

use super::CitadelWorkspaceService;
use citadel_sdk::prelude::{P2pPath, P2pPathCell, P2pPathStatus, PathClass, Ratchet};
use parking_lot::RwLock;
use std::collections::HashMap;

#[derive(Default)]
pub(crate) struct PeerPaths(RwLock<HashMap<(u64, u64), P2pPathCell>>);

impl PeerPaths {
    /// Whether `cid`'s connection to `peer_cid` may carry `class` on its current path; `None`
    /// without such a connection.
    pub(crate) fn permits(&self, cid: u64, peer_cid: u64, class: PathClass) -> Option<bool> {
        self.0
            .read()
            .get(&(cid, peer_cid))
            .map(|cell| cell.permits(class))
    }

    /// Whether `cid`'s connection to `peer_cid` is on the server relay because the peer's agent
    /// is too old to open a direct path with this one.
    pub(crate) fn peer_outdated(&self, cid: u64, peer_cid: u64) -> bool {
        self.0.read().get(&(cid, peer_cid)).is_some_and(|cell| {
            cell.get() == P2pPath::ServerRelay
                && cell.last_outcome().is_some_and(|last| last.peer_outdated)
        })
    }

    /// Whether `cid`'s connection to `peer_cid` is on the server relay with an attempt to leave
    /// it under way or due: whether it will, and if not why, is not known yet.
    pub(crate) fn path_pending(&self, cid: u64, peer_cid: u64) -> bool {
        self.0
            .read()
            .get(&(cid, peer_cid))
            .is_some_and(|cell| pending(cell.status()))
    }

    /// Whether `cid`'s connection to `peer_cid` is on the server relay with nothing trying to
    /// move it: its campaign gave up, or its TURN route was released as unused.
    pub(crate) fn path_parked(&self, cid: u64, peer_cid: u64) -> bool {
        self.0
            .read()
            .get(&(cid, peer_cid))
            .is_some_and(|cell| parked(cell.status()))
    }

    /// Every connection of `cid`, or only the one to `peer_cid`.
    fn forget(&self, cid: u64, peer_cid: Option<u64>) {
        forget(&mut self.0.write(), cid, peer_cid);
    }
}

fn pending(status: P2pPathStatus) -> bool {
    status.path == P2pPath::ServerRelay && status.upgrading && !status.closed
}

fn parked(status: P2pPathStatus) -> bool {
    status.path == P2pPath::ServerRelay && !status.upgrading && !status.closed
}

/// Drops `cid`'s entries, or only its one for `peer_cid`.
fn forget<V>(map: &mut HashMap<(u64, u64), V>, cid: u64, peer_cid: Option<u64>) {
    map.retain(|(session, peer), _| *session != cid || peer_cid.is_some_and(|p| p != *peer));
}

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// `cid`'s connection to `peer_cid` is up on `cell`; it replaces any earlier one.
    pub(crate) fn peer_path_up(&self, cid: u64, peer_cid: u64, cell: P2pPathCell) {
        self.peer_paths
            .0
            .write()
            .insert((cid, peer_cid), cell.clone());
        self.telemetry_track_turn(cid, peer_cid, cell);
    }

    /// The session ended, or only its connection to `peer_cid`: their cells go with them.
    pub(crate) fn peer_paths_forget(&self, cid: u64, peer_cid: Option<u64>) {
        self.peer_paths.forget(cid, peer_cid);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forgetting_one_peer_keeps_the_sessions_others() {
        let mut map: HashMap<(u64, u64), ()> = [((1, 7), ()), ((1, 8), ()), ((2, 7), ())].into();
        forget(&mut map, 1, Some(7));
        assert!(!map.contains_key(&(1, 7)) && map.contains_key(&(1, 8)));
        forget(&mut map, 1, None);
        assert_eq!(map.keys().collect::<Vec<_>>(), vec![&(2, 7)]);
    }

    fn on(path: P2pPath, upgrading: bool, closed: bool) -> P2pPathStatus {
        P2pPathStatus {
            path,
            relayed_both: false,
            upgrading,
            closed,
        }
    }

    /// A call waits for a relayed connection that is trying to leave the relay, and wakes one
    /// that is not (a released TURN route, a campaign that gave up); a P2P or closed one is
    /// neither.
    #[test]
    fn a_relayed_connection_is_pending_while_upgrading_and_parked_otherwise() {
        assert!(pending(on(P2pPath::ServerRelay, true, false)));
        assert!(!parked(on(P2pPath::ServerRelay, true, false)));
        assert!(parked(on(P2pPath::ServerRelay, false, false)));
        assert!(!pending(on(P2pPath::ServerRelay, false, false)));
        for status in [
            on(P2pPath::ServerRelay, false, true),
            on(P2pPath::ServerRelay, true, true),
            on(P2pPath::Turn, false, false),
            on(P2pPath::Direct, false, false),
        ] {
            assert!(!pending(status) && !parked(status), "{status:?}");
        }
    }
}
