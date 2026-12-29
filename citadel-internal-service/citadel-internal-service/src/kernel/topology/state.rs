//! What the agent holds for the network view: each session's path pins and its emitter's wake.
//! A pin is per session, peer and traffic class: this device's preference, applied to every
//! connection to that peer while the session lasts, and forgotten when it ends. It stays recorded
//! while the pinned path is out and automatic selection chooses.

use citadel_internal_service_types::{PathCategory, TrafficClassReport};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::sync::Notify;

type PinKey = (u64, u64, TrafficClassReport);

pub(crate) struct TopologyState {
    /// This run of the agent, drawn once at start: what a page orders `seq` within.
    instance: u64,
    seq: AtomicU64,
    pins: Mutex<HashMap<PinKey, PathCategory>>,
    emitters: Mutex<HashMap<u64, Arc<Notify>>>,
}

impl Default for TopologyState {
    fn default() -> Self {
        Self {
            instance: uuid::Uuid::new_v4().as_u64_pair().0,
            seq: AtomicU64::default(),
            pins: Mutex::default(),
            emitters: Mutex::default(),
        }
    }
}

impl TopologyState {
    /// This run of the agent. A restart counts `seq` from 1 again under a new instance, so a page
    /// holding the last run's map takes the new run's first one rather than dropping it as older.
    pub(crate) fn instance(&self) -> u64 {
        self.instance
    }

    /// The next snapshot's sequence number: increasing across the agent's sessions within this run.
    pub(crate) fn next_seq(&self) -> u64 {
        self.seq.fetch_add(1, Ordering::Relaxed) + 1
    }

    pub(crate) fn pin(
        &self,
        cid: u64,
        peer_cid: u64,
        class: TrafficClassReport,
        path: Option<PathCategory>,
    ) {
        let mut pins = self.pins.lock();
        match path {
            Some(path) => pins.insert((cid, peer_cid, class), path),
            None => pins.remove(&(cid, peer_cid, class)),
        };
    }

    /// Every pin on `cid`'s connection to `peer_cid`.
    pub(crate) fn pins_of(
        &self,
        cid: u64,
        peer_cid: u64,
    ) -> Vec<(TrafficClassReport, PathCategory)> {
        self.pins
            .lock()
            .iter()
            .filter(|((c, p, _), _)| *c == cid && *p == peer_cid)
            .map(|((_, _, class), path)| (*class, *path))
            .collect()
    }

    /// The session's emitter wake, and whether it was just made (so its emitter must start).
    pub(crate) fn emitter(&self, cid: u64) -> (Arc<Notify>, bool) {
        let mut emitters = self.emitters.lock();
        match emitters.get(&cid) {
            Some(wake) => (wake.clone(), false),
            None => {
                let wake = Arc::new(Notify::new());
                emitters.insert(cid, wake.clone());
                (wake, true)
            }
        }
    }

    /// Asks the session's emitter, if it runs, to look again now.
    pub(crate) fn wake(&self, cid: u64) {
        if let Some(wake) = self.emitters.lock().get(&cid) {
            wake.notify_one();
        }
    }

    /// The session ended: its pins go, and its emitter stops at its next look.
    pub(crate) fn forget_session(&self, cid: u64) {
        self.pins.lock().retain(|(c, _, _), _| *c != cid);
        if let Some(wake) = self.emitters.lock().remove(&cid) {
            wake.notify_one();
        }
    }

    /// Whether a window asked for the session's view since it began.
    pub(crate) fn watched(&self, cid: u64) -> bool {
        self.emitters.lock().contains_key(&cid)
    }

    /// Whether `wake` is still the session's emitter.
    pub(crate) fn emits(&self, cid: u64, wake: &Arc<Notify>) -> bool {
        self.emitters
            .lock()
            .get(&cid)
            .is_some_and(|w| Arc::ptr_eq(w, wake))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use TrafficClassReport::{Reliable, Unreliable};

    #[test]
    fn pins_are_per_peer_and_class_and_go_with_the_session() {
        let state = TopologyState::default();
        state.pin(1, 7, Unreliable, Some(PathCategory::OwnedRelay));
        state.pin(1, 7, Reliable, Some(PathCategory::Direct));
        state.pin(1, 8, Reliable, Some(PathCategory::ServerRelay));
        state.pin(2, 7, Reliable, Some(PathCategory::Direct));
        let mut of_7 = state.pins_of(1, 7);
        of_7.sort_by_key(|(class, _)| *class as u8);
        assert_eq!(
            of_7,
            [
                (Reliable, PathCategory::Direct),
                (Unreliable, PathCategory::OwnedRelay)
            ]
        );
        state.pin(1, 7, Reliable, None);
        assert_eq!(
            state.pins_of(1, 7),
            [(Unreliable, PathCategory::OwnedRelay)]
        );
        state.forget_session(1);
        assert!(state.pins_of(1, 7).is_empty() && state.pins_of(1, 8).is_empty());
        // Control: another session's pin survives.
        assert_eq!(state.pins_of(2, 7), [(Reliable, PathCategory::Direct)]);
    }

    #[test]
    fn a_forgotten_session_s_emitter_stops_and_a_new_one_starts_fresh() {
        let state = TopologyState::default();
        let (wake, started) = state.emitter(1);
        assert!(
            !state.watched(2),
            "a session nobody asked about is not watched"
        );
        assert!(started && state.emits(1, &wake) && state.watched(1));
        assert!(!state.emitter(1).1, "one emitter per session");
        state.forget_session(1);
        assert!(!state.emits(1, &wake) && !state.watched(1));
        let (fresh, started) = state.emitter(1);
        assert!(started && !Arc::ptr_eq(&wake, &fresh));
    }

    /// A restarted agent counts its maps from 1 again, so each run must say which it is: a page
    /// orders maps by `seq` only within one run (`store.ts` `isNewer`).
    #[test]
    fn each_run_names_itself_and_counts_from_one() {
        let first = TopologyState::default();
        assert_eq!((first.next_seq(), first.next_seq()), (1, 2));
        let restarted = TopologyState::default();
        assert_eq!(restarted.next_seq(), 1);
        assert_ne!(first.instance(), restarted.instance());
        assert_eq!(first.instance(), first.instance());
    }
}
