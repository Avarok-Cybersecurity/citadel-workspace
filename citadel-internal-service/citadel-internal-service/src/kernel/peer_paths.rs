//! Each live peer connection's path cell, for decisions that depend on the path it is on now:
//! whether a call may start (requests/media/path_gate.rs) and how many bytes rode TURN
//! (telemetry/turn_ledger). Registered once per connection, where it comes up, on both the
//! dialling and the accepting side; a session's go when it ends.

use super::requests::media::renegotiate::Redial;
use super::requests::media::wake::Wake;
use super::CitadelWorkspaceService;
use citadel_sdk::prelude::{P2pPath, P2pPathCell, P2pPathStatus, PathClass, Ratchet};
use parking_lot::{Mutex, RwLock};
use std::collections::HashMap;

#[derive(Default)]
pub(crate) struct PeerPaths {
    cells: RwLock<HashMap<(u64, u64), P2pPathCell>>,
    /// The wake a call last made on each connection parked on the relay (requests/media/wake.rs).
    wakes: Mutex<HashMap<(u64, u64), Wake>>,
    /// The re-dial a call last made for a UDP channel (requests/media/renegotiate.rs). Outlives
    /// the connection it replaced, which is the point.
    redials: Mutex<HashMap<(u64, u64), Redial>>,
    /// Each session's path pins and network-view emitter (kernel/topology).
    pub(crate) topology: super::topology::state::TopologyState,
}

impl PeerPaths {
    /// Whether `cid`'s connection to `peer_cid` can carry a call on its current path; `None`
    /// without such a connection. Media rides the connection's datagram channel, which only a
    /// P2P path has: on the server relay there is none, whatever the policy lets the relay carry,
    /// so a call there waits for a path exactly as one the policy keeps off the relay does.
    pub(crate) fn carries_media(&self, cid: u64, peer_cid: u64) -> Option<bool> {
        self.cells.read().get(&(cid, peer_cid)).map(|cell| {
            cell.permits(PathClass::Media) && cell.path_of(PathClass::Media) != P2pPath::ServerRelay
        })
    }

    /// Whether `cid`'s connection to `peer_cid` is on the server relay because the peer's agent
    /// is too old to open a direct path with this one.
    pub(crate) fn peer_outdated(&self, cid: u64, peer_cid: u64) -> bool {
        self.cells.read().get(&(cid, peer_cid)).is_some_and(|cell| {
            cell.get() == P2pPath::ServerRelay
                && cell.last_outcome().is_some_and(|last| last.peer_outdated)
        })
    }

    /// Whether `cid`'s connection to `peer_cid` is on the server relay with an attempt to leave
    /// it under way or due: whether it will, and if not why, is not known yet.
    pub(crate) fn path_pending(&self, cid: u64, peer_cid: u64) -> bool {
        self.cells
            .read()
            .get(&(cid, peer_cid))
            .is_some_and(|cell| pending(cell.status()))
    }

    /// Whether `cid`'s connection to `peer_cid` is on the server relay with nothing trying to
    /// move it: its campaign gave up, or its TURN route was released as unused.
    pub(crate) fn path_parked(&self, cid: u64, peer_cid: u64) -> bool {
        self.cells
            .read()
            .get(&(cid, peer_cid))
            .is_some_and(|cell| parked(cell.status()))
    }

    /// The latest attempt number of `cid`'s connection to `peer_cid` (0 before any).
    pub(crate) fn last_attempt(&self, cid: u64, peer_cid: u64) -> u32 {
        self.cells
            .read()
            .get(&(cid, peer_cid))
            .and_then(|cell| cell.last_outcome())
            .map_or(0, |outcome| outcome.attempt)
    }

    /// Every live connection of `cid`, by peer.
    pub(crate) fn cells_of(&self, cid: u64) -> Vec<(u64, P2pPathCell)> {
        let cells = self.cells.read();
        cells
            .iter()
            .filter(|((c, _), _)| *c == cid)
            .map(|((_, p), cell)| (*p, cell.clone()))
            .collect()
    }

    pub(crate) fn cell(&self, cid: u64, peer_cid: u64) -> Option<P2pPathCell> {
        self.cells.read().get(&(cid, peer_cid)).cloned()
    }

    /// The wake a call last made on `cid`'s connection to `peer_cid`, and room to record the next.
    pub(crate) fn wakes(&self) -> parking_lot::MutexGuard<'_, HashMap<(u64, u64), Wake>> {
        self.wakes.lock()
    }

    /// The re-dial a call last made on `cid`'s link to `peer_cid`, and room to record the next.
    pub(crate) fn redials(&self) -> parking_lot::MutexGuard<'_, HashMap<(u64, u64), Redial>> {
        self.redials.lock()
    }

    /// Every connection of `cid`, or only the one to `peer_cid`.
    fn forget(&self, cid: u64, peer_cid: Option<u64>) {
        forget(&mut self.cells.write(), cid, peer_cid);
        forget(&mut self.wakes.lock(), cid, peer_cid);
        // A link's end is what a re-dial is made of; only the session's end forgets it.
        if peer_cid.is_none() {
            forget(&mut self.redials.lock(), cid, None);
            self.topology.forget_session(cid);
        } else {
            self.topology.wake(cid);
        }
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
        // A new connection counts its attempts from 1: an earlier one's wake says nothing of it.
        self.peer_paths.wakes.lock().remove(&(cid, peer_cid));
        self.peer_paths
            .cells
            .write()
            .insert((cid, peer_cid), cell.clone());
        self.topology_track(cid, peer_cid, &cell);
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
