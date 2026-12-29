//! Reading a Linux caller (06 §6.1): the user and effective group it had when it connected, the
//! program it runs, and whether it is still that process. core/calling.rs judges.

use std::fs;
use std::io;
use std::os::fd::{AsFd, OwnedFd};
use std::os::unix::fs::MetadataExt;
use std::os::unix::net::UnixStream;

use nix::errno::Errno;
use nix::poll::{poll, PollFd, PollFlags, PollTimeout};
use nix::sys::socket::getsockopt;
use nix::sys::socket::sockopt::{PeerCredentials, PeerPidfd};
use nix::unistd::Group;

use crate::core::callers::Callers;
use crate::core::calling::{self, judge, FileId, Installed, Refused};
use crate::os::tool::trusted;
use crate::server::peer::Ruling;

pub fn ruling(sock: &UnixStream, callers: &Callers) -> io::Result<Ruling> {
    let cred = getsockopt(sock, PeerCredentials).map_err(io::Error::from)?;
    let pid = cred.pid();
    let program = fs::read_link(format!("/proc/{pid}/exe")).unwrap_or_default();
    let who = format!("process {pid}, user {}, {program:?}", cred.uid());
    let verdict = Process::that_connected(sock, pid).and_then(|process| {
        let installed = installed(callers).unwrap_or_else(|e| {
            log::error!("VPN helper: the installed agent cannot admit anyone: {e}");
            None
        });
        judge(callers, cred.uid(), cred.gid(), installed.as_ref(), || {
            program_of(pid)
        })?;
        process.still_there()
    });
    Ok(Ruling {
        person: cred.uid(),
        who,
        refused: verdict.err().map(|r| (r.to_string(), r.answer())),
    })
}

/// The process that connected, told from a later one with its number.
enum Process {
    /// The kernel's own handle of it (Linux 6.5).
    Handle(OwnedFd),
    /// Its number, and when the process that has it now started.
    Started(i32, u64),
}

impl Process {
    fn that_connected(sock: &UnixStream, pid: i32) -> Result<Self, Refused> {
        match getsockopt(sock, PeerPidfd) {
            Ok(fd) => Ok(Self::Handle(fd)),
            Err(Errno::ENOPROTOOPT) => start_of(pid).map(|at| Self::Started(pid, at)),
            Err(_) => Err(Refused::Gone),
        }
    }

    /// Asked last: then everything read by its number was its own.
    fn still_there(&self) -> Result<(), Refused> {
        let there = match self {
            Self::Handle(fd) => {
                let mut ended = [PollFd::new(fd.as_fd(), PollFlags::POLLIN)];
                poll(&mut ended, PollTimeout::ZERO) == Ok(0)
            }
            Self::Started(pid, at) => start_of(*pid) == Ok(*at),
        };
        there.then_some(()).ok_or(Refused::Gone)
    }
}

fn start_of(pid: i32) -> Result<u64, Refused> {
    let stat = fs::read(format!("/proc/{pid}/stat")).map_err(|_| Refused::Gone)?;
    calling::started(&String::from_utf8_lossy(&stat)).ok_or(Refused::Gone)
}

/// The group the callers file names. It is reserved: one with members, or root's, says nothing
/// of who has it.
pub fn agent_group(callers: &Callers) -> io::Result<Option<u32>> {
    let Some(name) = &callers.agent_group else {
        return Ok(None);
    };
    let group = Group::from_name(name)?
        .ok_or_else(|| io::Error::other(format!("there is no group {name}")))?;
    if !group.mem.is_empty() || group.gid.as_raw() == 0 {
        return Err(io::Error::other(format!(
            "the group {name} is not the agent's alone"
        )));
    }
    Ok(Some(group.gid.as_raw()))
}

/// The agent the callers file names by path, as it is now.
fn installed(callers: &Callers) -> io::Result<Option<Installed>> {
    let Some(group) = agent_group(callers)? else {
        return Ok(None);
    };
    let mut files = Vec::new();
    for path in &callers.agent_paths {
        trusted(path)?;
        files.push(id(&fs::metadata(path)?));
    }
    Ok(Some(Installed { files, group }))
}

fn id(meta: &fs::Metadata) -> FileId {
    FileId {
        device: meta.dev(),
        inode: meta.ino(),
    }
}

/// The caller's program by the kernel's own link to it, which no mount of the caller's changes.
fn program_of(pid: i32) -> Result<FileId, Refused> {
    match fs::metadata(format!("/proc/{pid}/exe")) {
        Ok(meta) => Ok(id(&meta)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Err(Refused::Gone),
        Err(_) => Err(Refused::Unreadable),
    }
}
