//! Linux's one-time approval (06 §6.2): the agent runs `pkexec citadel-vpn-helper authorize-user
//! --uid <its uid>`; polkit asks for the password once; this adds that user. A
//! user may add only themself: pkexec says who asked.

use std::fs::OpenOptions;
use std::io::{self, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

use citadel_vpn_helper_client::LINUX_CALLERS;

use crate::server::peer::load;

pub fn authorize(uid: u32) -> io::Result<()> {
    let callers = Path::new(LINUX_CALLERS);
    if !nix::unistd::geteuid().is_root() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "run through pkexec",
        ));
    }
    let asked_by: Option<u32> = std::env::var("PKEXEC_UID")
        .ok()
        .and_then(|v| v.parse().ok());
    if asked_by != Some(uid) {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "a user may authorise only themself",
        ));
    }
    if load(callers)?.users.contains(&uid) {
        return Ok(());
    }
    let mut text = std::fs::read_to_string(callers)?;
    if !text.ends_with('\n') && !text.is_empty() {
        text.push('\n');
    }
    text.push_str(&format!("linux_user={uid}\n"));
    crate::core::callers::parse(&text).map_err(io::Error::other)?;
    let tmp = callers.with_extension("tmp");
    match std::fs::remove_file(&tmp) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    // Whoever asks chooses the umask, and the helper trusts no file that others may write.
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o644)
        .open(&tmp)?
        .write_all(text.as_bytes())?;
    std::fs::rename(&tmp, callers)
}
