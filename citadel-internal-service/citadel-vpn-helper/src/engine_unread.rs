//! A saved state the helper cannot read (12.3): it says nothing of what is in force, so a block
//! that is there stays, for [`KILL_SWITCH_HOLD_SECS`] from when that was first found and no longer.
//! Until then the helper is stuck on its journal: it applies nothing, and a person may turn it off.

use std::io;

use citadel_vpn_helper_client::wire::{Why, KILL_SWITCH_HOLD_SECS};

use crate::core::recovery::hold_left;
use crate::engine::{Engine, Unrestored};
use crate::engine_hold::OUTSIDE;
use crate::ports::{JournalStore, Os};

impl<O: Os, J: JournalStore> Engine<O, J> {
    pub(crate) fn cannot_read(&mut self, now: u64) -> Result<(), Unrestored> {
        self.journal = None;
        // Remembered, so a helper that restarts does not begin the time again.
        self.remember(|r| {
            if r.unread_since.is_none() {
                log::error!(target: "citadel", "VPN helper: its saved state cannot be read; a block that is there stays for {KILL_SWITCH_HOLD_SECS}s at most");
                r.unread_since = Some(now);
            }
        });
        let since = self.unread.or(self.record().unread_since).unwrap_or(now);
        self.unread = Some(since);
        if self.unread_is_over(now) {
            if self.unread != Some(0) {
                self.remember_end(Why::Unread, now);
            }
            self.remove_unread()?;
            log::warn!(target: "citadel", "VPN helper: the block's time is up: {OUTSIDE}");
            return Ok(());
        }
        let unreadable = io::Error::new(io::ErrorKind::InvalidData, "it cannot be read");
        self.settle(Err(Unrestored::journal(unreadable)))
    }

    pub(crate) fn unread_is_over(&self, now: u64) -> bool {
        self.unread
            .is_some_and(|since| hold_left(since, KILL_SWITCH_HOLD_SECS, now).is_none())
    }

    /// The person's "off": a later try, if this one fails, does not wait for the time either.
    pub(crate) fn off_unread(&mut self) -> Result<(), Unrestored> {
        self.unread = Some(0);
        self.remove_unread()
    }

    fn remove_unread(&mut self) -> Result<(), Unrestored> {
        let r = self
            .os
            .remove_rules()
            .map_err(Unrestored::rules)
            .and_then(|_| self.store.clear().map_err(Unrestored::journal));
        self.settle(r)?;
        self.unread = None;
        self.remember(|r| r.unread_since = None);
        Ok(())
    }
}
