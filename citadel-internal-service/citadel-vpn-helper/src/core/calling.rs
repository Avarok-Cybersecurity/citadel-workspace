//! Whether a Linux caller is the installed agent run by an authorised user (06 §6.1). Every part
//! is required and none is enough alone. Pure: what the kernel says of the connection and what
//! is installed are read by server/peer.rs.

use std::fmt;
use std::io::{self, Read};

use sha3::{Digest, Sha3_256};

use crate::core::callers::Callers;

/// A file itself, whatever name it has where it is looked at from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FileId {
    pub device: u64,
    pub inode: u64,
}

/// An agent named by path, as it is installed now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Installed {
    pub files: Vec<FileId>,
    pub group: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    User,
    /// It did not have the agent's group when it connected.
    Group,
    Program,
    /// Its program is on a mount that a user's own program serves (an AppImage's): what is read
    /// there is what that program says.
    ServedByAUser,
    TooLarge,
    Unreadable,
    /// The process that connected ended, or its number now belongs to another.
    Gone,
}

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::User => "its user is not authorised",
            Self::Group => "it was not started as the installed agent",
            Self::Program => "it is not the installed agent",
            Self::ServedByAUser => "it runs from an AppImage's mount, which cannot be verified",
            Self::TooLarge => "its program is larger than any agent",
            Self::Unreadable => "its program cannot be read",
            Self::Gone => "the process that connected is gone",
        })
    }
}

/// What reading the caller's own program gives: its identity, and, asked for only when a digest
/// is listed, its digest.
pub trait Program {
    fn id(&self) -> FileId;
    fn digest(&mut self) -> Result<[u8; 32], Refused>;
}

/// `uid` and `gid` are the peer credentials: what the caller was when it connected, `gid` its
/// effective group. The program is opened only for an authorised user.
pub fn judge<P: Program>(
    callers: &Callers,
    uid: u32,
    gid: u32,
    installed: Option<&Installed>,
    program: impl FnOnce() -> Result<P, Refused>,
) -> Result<(), Refused> {
    if !callers.users.contains(&uid) {
        return Err(Refused::User);
    }
    let by_path = installed.filter(|i| i.group == gid);
    if by_path.is_none() && callers.agent_digests.is_empty() {
        return Err(Refused::Group);
    }
    let mut program = program()?;
    if by_path.is_some_and(|i| i.files.contains(&program.id())) {
        return Ok(());
    }
    if callers.agent_digests.is_empty() {
        return Err(Refused::Program);
    }
    match callers.agent_digests.contains(&program.digest()?) {
        true => Ok(()),
        false => Err(Refused::Program),
    }
}

/// The SHA3-256 of a program of at most `limit` bytes, read in pieces: its size is the caller's
/// to choose.
pub fn digest(mut program: impl Read, limit: u64) -> io::Result<Option<[u8; 32]>> {
    let mut hash = Sha3_256::new();
    let mut piece = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = match program.read(&mut piece) {
            Ok(0) => return Ok(Some(hash.finalize().into())),
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        total += n as u64;
        if total > limit {
            return Ok(None);
        }
        hash.update(&piece[..n]);
    }
}

/// When a process started, from its `/proc/<pid>/stat`: with its number, one process and no
/// other. The program's own name comes first, in brackets, and may hold anything.
pub fn started(stat: &str) -> Option<u64> {
    let (_, after_name) = stat.rsplit_once(')')?;
    // Field 22 of proc(5), and the state is field 3.
    after_name.split_whitespace().nth(19)?.parse().ok()
}
