//! A saved state the helper cannot read (12.3): it says nothing of what is in force, so a block
//! that is there stays until a person turns the VPN off. Until then the helper is stuck on its
//! journal and applies nothing.

use std::io;

use crate::engine::{Engine, Unrestored};
use crate::ports::{JournalStore, Os};

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Unread {
    /// What is there stays.
    Kept,
    /// A person turned it off, and that did not finish: the next try goes on with it.
    TurnedOff,
}

impl<O: Os, J: JournalStore> Engine<O, J> {
    pub(crate) fn cannot_read(&mut self) -> Result<(), Unrestored> {
        self.journal = None;
        match self.unread {
            Some(Unread::TurnedOff) => return self.off_unread(),
            Some(Unread::Kept) => {}
            None => {
                log::error!(target: "citadel", "VPN helper: its saved state cannot be read; a block that is there stays until the VPN is turned off")
            }
        }
        self.unread = Some(Unread::Kept);
        let unreadable = io::Error::new(io::ErrorKind::InvalidData, "it cannot be read");
        self.settle(Err(Unrestored::journal(unreadable)))
    }

    /// The person's "off".
    pub(crate) fn off_unread(&mut self) -> Result<(), Unrestored> {
        self.unread = Some(Unread::TurnedOff);
        let r = self
            .os
            .remove_rules()
            .map_err(Unrestored::rules)
            .and_then(|_| self.store.clear().map_err(Unrestored::journal));
        self.settle(r)?;
        self.unread = None;
        Ok(())
    }
}
