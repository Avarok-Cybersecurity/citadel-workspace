//! `citadel-vpn-helper put-back`, run by the package's removal with the service stopped: the same
//! undo the service does when it starts, and then off. Nothing is left that would do it later.

use std::io;
use std::path::Path;

use crate::engine::Engine;
use crate::lender::Lender;
use crate::os::journal_file::{FileJournal, ShareFile};
use crate::os::linux::LinuxOs;
use crate::os::linux_share::LinuxShare;
use crate::ports::JournalStore;
use crate::share_ports::ShareStore;

pub fn put_back(journal_dir: &Path) -> io::Result<()> {
    if !journal_dir.try_exists()? {
        return Ok(()); // The service makes it, and never ran.
    }
    let mut journal = FileJournal::open(journal_dir)?;
    let mut share = ShareFile::open(journal_dir)?;
    // Unreadable is not absent. With neither file nothing is in force, and no tool is needed.
    if !matches!(journal.load(), Ok(None)) {
        off(journal)?;
    }
    if !matches!(share.load(), Ok(None)) && !Lender::start(LinuxShare::new()?, share).off() {
        return Err(io::Error::other(
            "the line this computer lends is not taken down",
        ));
    }
    Ok(())
}

fn off(journal: FileJournal) -> io::Result<()> {
    let mut engine = Engine::new(LinuxOs::new(None)?, journal);
    if let Err(why) = engine.recover() {
        log::warn!("VPN helper: what the last VPN left is not undone at the first try: {why}");
    }
    engine.stop().map_err(|why| {
        io::Error::other(format!(
            "the VPN's network settings are not put back: {why}"
        ))
    })
}
