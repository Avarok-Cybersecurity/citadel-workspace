//! Whether a Linux caller is the installed agent run by an authorised user (06 §6.1). Every part
//! is required and none is enough alone. Pure: what the kernel says of the connection and what
//! is installed are read by server/peer.rs.

use std::fmt;

use citadel_vpn_helper_client::wire::Refusal;

use crate::core::callers::Callers;

/// A file itself, whatever name it has where it is looked at from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FileId {
    pub device: u64,
    pub inode: u64,
}

/// The agent, as it is installed now.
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
            Self::Unreadable => "its program cannot be read",
            Self::Gone => "the process that connected is gone",
        })
    }
}

impl Refused {
    /// What the caller is told. One that is gone is told nothing.
    pub fn answer(self) -> Option<Refusal> {
        match self {
            Self::User => Some(Refusal::NotAuthorised),
            Self::Group | Self::Program | Self::Unreadable => Some(Refusal::NotTheAgent),
            Self::Gone => None,
        }
    }
}

/// `uid` and `gid` are the peer credentials: what the caller was when it connected, `gid` its
/// effective group. The program is opened only for the agent's group and an authorised user. The
/// group comes first, so a program that approval would not help is never told that it would.
pub fn judge(
    callers: &Callers,
    uid: u32,
    gid: u32,
    installed: Option<&Installed>,
    program: impl FnOnce() -> Result<FileId, Refused>,
) -> Result<(), Refused> {
    let installed = installed.filter(|i| i.group == gid).ok_or(Refused::Group)?;
    if !callers.users.contains(&uid) {
        return Err(Refused::User);
    }
    match installed.files.contains(&program()?) {
        true => Ok(()),
        false => Err(Refused::Program),
    }
}

/// When a process started, from its `/proc/<pid>/stat`: with its number, one process and no
/// other. The program's own name comes first, in brackets, and may hold anything.
pub fn started(stat: &str) -> Option<u64> {
    let (_, after_name) = stat.rsplit_once(')')?;
    // Field 22 of proc(5), and the state is field 3.
    after_name.split_whitespace().nth(19)?.parse().ok()
}
