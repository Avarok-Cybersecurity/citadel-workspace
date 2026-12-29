//! What the helper remembers of tunnels that ended (core/record.rs): whose they were, and the last
//! end each person was not told of. Not being able to write it is logged,
//! told with the end, and tried again; it stops nothing.

use citadel_vpn_helper_client::wire::{Ended, Why};

use crate::core::journal::State;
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
        self.write_record();
    }

    fn write_record(&mut self) {
        let record = self.record().clone();
        let written = self.store.keep(&record);
        if let (Err(err), false) = (&written, self.unwritten) {
            log::error!(target: "citadel", "VPN helper: writing what it remembers failed, trying again: {err}");
        }
        self.unwritten = written.is_err();
    }

    /// Tries again what could not be written. Whether everything is on disk.
    pub(crate) fn is_on_disk(&mut self) -> bool {
        if self.unwritten {
            self.write_record();
        }
        !self.unwritten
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
        self.remember_one(owner, tunnel, why, now);
    }

    fn remember_one(&mut self, owner: Option<u32>, tunnel: u64, why: Why, now: u64) {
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

    /// Keeps that whoever asks turned the VPN off, once. Whether that is on disk, or none while a
    /// tunnel or block of theirs is in force. One that is being put back is off already.
    pub(crate) fn keep_off(&mut self, now: u64) -> Option<bool> {
        let stopping = self.state() == Some(&State::Stopping);
        if !self.is_off() && !stopping && self.is_the_callers_to_change() {
            return None;
        }
        let owner = self.caller;
        let kept = |end: &End| end.owner == owner && end.why == Why::TurnedOff;
        if !self.record().ends.iter().any(kept) {
            let last = self.record();
            let tunnel = if last.owner == owner { last.tunnel } else { 0 };
            self.remember_one(owner, tunnel, Why::TurnedOff, now);
        }
        Some(self.is_on_disk())
    }

    /// The end whoever asks was not told of.
    pub(crate) fn untold(&mut self, now: u64) -> Option<Ended> {
        let (caller, on_disk) = (self.caller, self.is_on_disk());
        let ends = self.record().ends.iter().rev();
        ends.filter_map(|end| end.told_to(caller, now, on_disk))
            .next()
    }

    /// Forgets the ends whoever asks is told of, if `which` says so.
    pub(crate) fn forget_end(&mut self, which: impl Fn(&Ended) -> bool) {
        let caller = self.caller;
        self.forget(|end| end.told_to(caller, 0, false).as_ref().is_some_and(&which));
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
