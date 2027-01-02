//! The path each traffic class of a connection is shown as taking, and the user's pins: held on
//! the connection's path cell, so the application reads and pins through the cell it already
//! has, and the selection driver (`p2p_select_driver`) acts on them.

use citadel_io::tokio::sync::{watch, Notify};
use citadel_io::Mutex;
use citadel_types::proto::{PathRanking, PathSwitchConfig, RankedPath, Selection, TrafficClass};

use super::p2p_path::P2pPathCell;

/// The selection of each traffic class; `None` until the driver's first step.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PathSelections {
    pub reliable: Option<Selection>,
    pub unreliable: Option<Selection>,
}

impl PathSelections {
    pub fn of(&self, traffic: TrafficClass) -> Option<Selection> {
        match traffic {
            TrafficClass::Reliable => self.reliable,
            TrafficClass::Unreliable => self.unreliable,
        }
    }

    pub(crate) fn set(&mut self, traffic: TrafficClass, selection: Selection) {
        match traffic {
            TrafficClass::Reliable => self.reliable = Some(selection),
            TrafficClass::Unreliable => self.unreliable = Some(selection),
        }
    }
}

/// The pins asked for, and the selections published.
pub(crate) struct SelectSlot {
    pins: Mutex<Pins>,
    pinned: Notify,
    /// The policy the driver selects by: this node's own, from its session manager.
    policy: Mutex<Option<(PathRanking, PathSwitchConfig)>>,
    selections: watch::Sender<PathSelections>,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Pins {
    pub(crate) reliable: Option<RankedPath>,
    pub(crate) unreliable: Option<RankedPath>,
}

impl Pins {
    pub(crate) fn of(&self, traffic: TrafficClass) -> Option<RankedPath> {
        match traffic {
            TrafficClass::Reliable => self.reliable,
            TrafficClass::Unreliable => self.unreliable,
        }
    }
}

impl Default for SelectSlot {
    fn default() -> Self {
        Self {
            pins: Mutex::default(),
            pinned: Notify::new(),
            policy: Mutex::default(),
            selections: watch::Sender::new(PathSelections::default()),
        }
    }
}

// By hand: the browser's `Mutex` has no `Debug`.
impl std::fmt::Debug for SelectSlot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SelectSlot")
            .field("pins", &self.pins())
            .field("selections", &*self.selections.borrow())
            .finish()
    }
}

impl SelectSlot {
    pub(crate) fn pins(&self) -> Pins {
        *self.pins.lock()
    }

    /// Resolves at the next pin or unpin.
    pub(crate) async fn pin_changed(&self) {
        self.pinned.notified().await
    }

    /// Wakes the driver for a step now (a drain was asked for).
    pub(crate) fn nudge(&self) {
        self.pinned.notify_one();
    }

    pub(crate) fn set_policy(&self, ranking: PathRanking, cfg: PathSwitchConfig) {
        *self.policy.lock() = Some((ranking, cfg));
    }

    pub(crate) fn publish(&self, selections: PathSelections) {
        self.selections.send_if_modified(|held| {
            let changed = *held != selections;
            *held = selections;
            changed
        });
    }
}

impl P2pPathCell {
    /// Pins `path` for `traffic` on this connection (`None` returns it to automatic selection).
    /// The pin is a preference (`path_selector_pin`): it gives up no route that works, and a pinned
    /// path that stays broken is left for the outage and taken up again. The pin lives as long as the connection; the caller keeps it across connections.
    pub fn pin_path(&self, traffic: TrafficClass, path: Option<RankedPath>) {
        let slot = self.select_slot();
        let mut pins = slot.pins.lock();
        match traffic {
            TrafficClass::Reliable => pins.reliable = path,
            TrafficClass::Unreliable => pins.unreliable = path,
        }
        drop(pins);
        slot.pinned.notify_one();
    }

    /// The path `traffic` is pinned to, if any.
    pub fn pinned_path(&self, traffic: TrafficClass) -> Option<RankedPath> {
        let pins = self.select_slot().pins();
        match traffic {
            TrafficClass::Reliable => pins.reliable,
            TrafficClass::Unreliable => pins.unreliable,
        }
    }

    /// Each class's selection now.
    pub fn selections(&self) -> PathSelections {
        *self.select_slot().selections.borrow()
    }

    /// The ranking and switching rules this connection's selection follows: the node's own
    /// (`NodeBuilder::with_path_ranking`, `with_path_switch_config`). `None` before its selection
    /// starts.
    pub fn path_policy(&self) -> Option<(PathRanking, PathSwitchConfig)> {
        self.select_slot().policy.lock().clone()
    }

    /// A receiver that wakes when any class's selection changes.
    pub fn subscribe_selections(&self) -> watch::Receiver<PathSelections> {
        self.select_slot().selections.subscribe()
    }
}
