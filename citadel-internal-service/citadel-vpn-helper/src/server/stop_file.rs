//! `citadel-vpn-helper stop`, run by an administrator: the VPN turned off without the socket, so
//! nothing connected there can hold it up. The word is a file in the journal's directory, which
//! only root can write; the service takes it away once the machine is back as it was.

use std::fs::{self, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crate::os::tool::trusted;

const NAME: &str = "stop";
/// Longer than the service's look (session.rs, every two seconds) and one restore.
const DONE_WITHIN: Duration = Duration::from_secs(30);

fn file(journal_dir: &Path) -> PathBuf {
    journal_dir.join(NAME)
}

pub fn ask(journal_dir: &Path) -> io::Result<()> {
    trusted(journal_dir)?;
    let file = file(journal_dir);
    OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(&file)?;
    let asked = Instant::now();
    while asked.elapsed() < DONE_WITHIN {
        if !file.exists() {
            println!("The VPN is off. Your traffic leaves without the VPN.");
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    // It stays: a service that starts later still does it.
    Err(io::Error::other(
        "the helper has not turned the VPN off; it does so once its service runs (systemctl restart citadel-vpn-helper), and a restart of this computer starts that too",
    ))
}

pub fn asked(journal_dir: &Path) -> bool {
    file(journal_dir).exists()
}

pub fn done(journal_dir: &Path) {
    if let Err(e) = fs::remove_file(file(journal_dir)) {
        log::error!("VPN helper: the administrator's stop is done but its file stays: {e}");
    }
}
