//! What the helper remembers of tunnels that ended (core/record.rs): whose they were, and the last
//! end each person was not told of. Not being able to keep it is logged and stops nothing.

use citadel_vpn_helper_client::wire::{Ended, Why};

use crate::core::record::{may, End, Record};
use crate::engine::{Engine, Unrestored};
use crate::ports::{JournalStore, Os};

impl<O: Os, J: JournalStore> Engine<O, J> {
    /// The record, read once.
    pub(crate) fn record(&mut self) -> &mut Record {
        let store = &mut self.store;
        self.record.get_or_insert_with(|| {
            let read = store.record().map_err(|e| e.to_string());
            let read = read.and_then(|bytes| bytes.map(|b| Record::decode(&b)).transpose());
            read.unwrap_or_else(|why| {
                log::error!(target: "citadel", "VPN helper: what it remembers cannot be read: {why}");
                None
            })
            .unwrap_or_default()
        })
    }

    pub(crate) fn remember(&mut self, change: impl FnOnce(&mut Record)) {
        change(self.record());
        let record = self.record().clone();
        if let Err(err) = self.store.keep(&record) {
            log::error!(target: "citadel", "VPN helper: remembering failed: {err}");
        }
    }

    /// The journal just begun is the tunnel of whoever asks.
    pub(crate) fn is_the_callers(&mut self) {
        let owner = self.caller;
        self.journal_mut().owner = owner;
        let tunnel = self.journal().apply.tunnel;
        self.remember(|r| (r.owner, r.tunnel) = (owner, tunnel));
    }

    /// Whose what is in force is, and its number.
    fn whose(&mut self) -> (Option<u32>, u64) {
        match &self.journal {
            Some(j) => (j.owner, j.apply.tunnel),
            None => (self.record().owner, self.record().tunnel),
        }
    }

    /// Whether whoever asks may turn off or replace what is in force.
    pub(crate) fn is_the_callers_to_change(&mut self) -> bool {
        self.is_off() || may(self.whose().0, self.caller)
    }

    /// Whether a tunnel was applied before, and whoever asks may turn that person's off.
    pub(crate) fn was_the_callers(&mut self) -> bool {
        let owner = self.record().owner;
        owner.is_some() && may(owner, self.caller)
    }

    pub(crate) fn remember_end(&mut self, why: Why, now: u64) {
        let (owner, tunnel) = self.whose();
        self.remember(|r| {
            r.ends.retain(|end| end.owner != owner);
            r.ends.push(End {
                owner,
                tunnel,
                why,
                at_unix: now,
            })
        });
    }

    /// Everything put back without the agent asking for it.
    pub(crate) fn end(&mut self, why: Why, now: u64) -> Result<(), Unrestored> {
        self.remember_end(why, now);
        self.restore()
    }

    /// The end whoever asks was not told of.
    pub(crate) fn untold(&mut self, now: u64) -> Option<Ended> {
        let caller = self.caller;
        let ends = self.record().ends.iter().rev();
        ends.filter_map(|end| end.told_to(caller, now)).next()
    }

    /// Forgets the ends whoever asks is told of, if `which` says so.
    pub(crate) fn forget_end(&mut self, which: impl Fn(&Ended) -> bool) {
        let caller = self.caller;
        self.forget(|end| end.told_to(caller, 0).as_ref().is_some_and(&which));
    }

    /// Whoever asks has a new tunnel: what ended theirs is over. Another person's stays, also
    /// where root is the one that asks.
    pub(crate) fn forget_own_end(&mut self) {
        let caller = self.caller;
        self.forget(|end| end.owner.is_none() || end.owner == caller);
    }

    fn forget(&mut self, over: impl Fn(&End) -> bool) {
        if self.record().ends.iter().any(&over) {
            self.remember(|r| r.ends.retain(|end| !over(end)));
        }
    }
}
