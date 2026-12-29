//! The group the installed agent runs set-group-id to (06 §6.1). The helper reads a caller's
//! effective group as it was when it connected, so the agent holds it then and at no other time:
//! nothing it starts and no file it makes has it. The process's own ids are the only record of
//! it. An agent installed without the group has nothing to put down or take up.

use std::io;

use nix::unistd::{getresgid, setresgid, Gid};

/// The agent's first act, before it reads anything or starts anything: the effective group goes
/// back to the person's and only the saved one keeps the reserved group.
pub fn put_down() -> io::Result<()> {
    let ids = getresgid()?;
    if ids.effective == ids.real {
        return Ok(());
    }
    setresgid(ids.real, ids.real, ids.effective)?;
    let now = getresgid()?;
    if now.effective != ids.real {
        return Err(io::Error::other("the agent's reserved group stayed on"));
    }
    Ok(())
}

/// Whether this process was given the group: the installed agent, and no other copy of it.
pub fn given() -> io::Result<bool> {
    let ids = getresgid()?;
    Ok(ids.saved != ids.effective)
}

/// Runs `connect` with the reserved group, if this process was given one, as this thread's
/// alone: a program another thread starts meanwhile does not get it.
pub fn holding<T>(connect: impl FnOnce() -> T) -> io::Result<T> {
    let ids = getresgid()?;
    if !given()? {
        return Ok(connect());
    }
    let _back = PutBack(ids.effective);
    this_threads(ids.saved)?;
    Ok(connect())
}

/// Puts the thread's group back however the connecting ended.
struct PutBack(Gid);

impl Drop for PutBack {
    fn drop(&mut self) {
        if this_threads(self.0).is_err() {
            // The real group is always allowed. A thread left with the other one would hand it on.
            std::process::abort();
        }
    }
}

/// The calling thread's effective group. The C library's call would change every thread's.
#[allow(unsafe_code)]
fn this_threads(effective: Gid) -> io::Result<()> {
    let keep = nix::libc::gid_t::MAX;
    // SAFETY: setresgid takes three ids by value and touches no memory of this process.
    let done =
        unsafe { nix::libc::syscall(nix::libc::SYS_setresgid, keep, effective.as_raw(), keep) };
    match done {
        0 => Ok(()),
        _ => Err(io::Error::last_os_error()),
    }
}
