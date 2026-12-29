//! [`OsGuard`]: what `get_from_os()` changed, undone newest first when it is dropped. The device
//! is the first thing obtained, so closing it is the last thing undone; an exit's egress, added
//! after the device, comes off before it.

use std::io;

type UndoFn = Box<dyn FnOnce() -> io::Result<()> + Send>;

/// Owns the OS changes of one tunnel end. Dropping it restores the machine.
#[must_use = "dropping the guard undoes the OS changes at once"]
pub struct OsGuard {
    undo: Vec<(&'static str, UndoFn)>,
}

impl OsGuard {
    pub(crate) fn new() -> Self {
        Self { undo: Vec::new() }
    }

    /// Records the undo of a change that has just been made. Later entries are undone first.
    pub(crate) fn push(
        &mut self,
        what: &'static str,
        undo: impl FnOnce() -> io::Result<()> + Send + 'static,
    ) {
        self.undo.push((what, Box::new(undo)));
    }

    /// What will be undone, newest first.
    pub fn pending(&self) -> Vec<&'static str> {
        self.undo.iter().rev().map(|(what, _)| *what).collect()
    }
}

impl Drop for OsGuard {
    fn drop(&mut self) {
        // Every undo runs even when an earlier one fails: a route left behind is worse than a
        // second error in the log.
        while let Some((what, undo)) = self.undo.pop() {
            if let Err(err) = undo() {
                log::error!(target: "citadel", "VPN: undoing {what} failed: {err}");
            }
        }
    }
}

impl std::fmt::Debug for OsGuard {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OsGuard")
            .field("pending", &self.pending())
            .finish()
    }
}
