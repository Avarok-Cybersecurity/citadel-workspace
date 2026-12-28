//! macOS: the sockets held by this user's own processes, from the public process interface
//! (libproc.h). The system's table of every socket is withheld from ordinary programs (macOS 27
//! returns its header and no rows), so another user's connection is not named: it is simply not
//! among this user's, and is refused as not found.
//!
//! A UDP caller is taken by its connection, when this user has a socket connected to the agent and
//! kept to itself, or by its port (`BY_PORT`), when this user has a socket there that could have
//! sent the packet: Firefox does not connect its socket, and Safari lets its port be shared.
//! `same-user-strict` takes callers by their connection only.

use super::choice::{CONNECTION_OWNER_FLAG, SAME_USER_STRICT};
use super::macos_socket::{held, Held, INI_IPV4, INI_IPV6};
use super::{Connection, ConnectionOwners, Lookup, LookupError, Protocol};
use std::ffi::c_int;
use std::time::{Duration, Instant};

/// Whether `same-user` also takes a UDP caller by its port.
const BY_PORT: bool = true;
/// How often such admissions are written down, with their count.
const WRITTEN_EVERY: Duration = Duration::from_secs(60);

/// How often a list that outgrew its buffer is read again.
const TRIES: usize = 4;

const PROC_UID_ONLY: u32 = 4;

pub(super) struct OwnProcesses {
    user: u32,
    /// The agent itself: it is this user's too, and never its own caller.
    skipped: Option<libc::pid_t>,
    by_port: bool,
    taken_by_port: u64,
    written: Option<Instant>,
}

impl OwnProcesses {
    pub(super) fn of(user: u32) -> Self {
        // SAFETY: getpid takes no arguments and cannot fail.
        let skipped = Some(unsafe { libc::getpid() });
        Self {
            user,
            skipped,
            by_port: BY_PORT,
            taken_by_port: 0,
            written: None,
        }
    }

    /// Callers taken by their connection only.
    pub(super) fn strict(self) -> Self {
        Self {
            by_port: false,
            ..self
        }
    }

    /// For tests whose client runs in the test's own process.
    #[cfg(test)]
    pub(super) fn including_this_one(user: u32) -> Self {
        Self {
            skipped: None,
            ..Self::of(user)
        }
    }

    fn sockets(&self) -> Result<Vec<Held>, LookupError> {
        let user = self.user;
        // SAFETY (each closure): the pointer and length describe the buffer `whole_list` made,
        // and a null buffer asks for the size alone.
        let pids: Vec<libc::pid_t> = whole_list(|buffer, bytes| unsafe {
            libc::proc_listpids(PROC_UID_ONLY, user, buffer, bytes)
        })?
        .ok_or_else(|| LookupError::Failed("this user's processes could not be listed".into()))?;
        let mut rows = Vec::new();
        for pid in pids
            .into_iter()
            .filter(|pid| *pid > 0 && Some(*pid) != self.skipped)
        {
            let files: Option<Vec<libc::proc_fdinfo>> = whole_list(|buffer, bytes| unsafe {
                libc::proc_pidinfo(pid, libc::PROC_PIDLISTFDS, 0, buffer, bytes)
            })?;
            // A process that ended meanwhile holds nothing.
            for file in files.unwrap_or_default() {
                if file.proc_fdtype == libc::PROX_FDTYPE_SOCKET as u32 {
                    rows.extend(held(pid, file.proc_fd, user));
                }
            }
        }
        Ok(rows)
    }
}

impl OwnProcesses {
    fn count_by_port(&mut self) {
        self.taken_by_port += 1;
        if self.written.is_some_and(|at| at.elapsed() < WRITTEN_EVERY) {
            return;
        }
        self.written = Some(Instant::now());
        log::info!(target: super::OWNER_LOG_TARGET,
            "WebTransport: {} connections so far taken by their port. {CONNECTION_OWNER_FLAG} \
             {SAME_USER_STRICT} takes them by their connection only.",
            self.taken_by_port);
    }

    fn owner(&mut self, sockets: &[Held], one: &Connection) -> Vec<u32> {
        let certain = sockets.iter().filter(|held| held.is_the_connection(one));
        let certain = one.owners_in(&certain.map(|held| held.row).collect::<Vec<_>>());
        if !certain.is_empty() || !self.by_port {
            return certain;
        }
        if sockets.iter().any(|held| held.could_have_sent(one)) {
            self.count_by_port();
            return vec![self.user];
        }
        Vec::new()
    }
}

impl ConnectionOwners for OwnProcesses {
    fn owners(&mut self, asked: &[Connection]) -> Vec<Lookup> {
        let sockets = self.sockets();
        asked
            .iter()
            .map(|one| match &sockets {
                Ok(sockets) => Ok(self.owner(sockets, one)),
                Err(e) => Err(e.clone()),
            })
            .collect()
    }
}

impl Held {
    /// TCP names both ends, so its own row is proof.
    fn is_the_connection(&self, one: &Connection) -> bool {
        self.row.protocol == Protocol::Tcp || (!self.shareable && self.row.remote == one.agent)
    }

    /// A UDP socket on the caller's address and port, of its family, that is not connected to
    /// anyone but the agent.
    fn could_have_sent(&self, one: &Connection) -> bool {
        let family = if one.client.ip.is_ipv4() {
            INI_IPV4
        } else {
            INI_IPV6
        };
        self.row.protocol == Protocol::Udp
            && one.is_clients_end(&self.row)
            && self.families & family != 0
            && (self.row.remote == one.agent || self.row.remote.port == 0)
    }
}

/// Read a list whose length changes: sized, read with room to spare, and read again if it filled
/// its buffer. `None` when the system will not list it.
fn whole_list<T: Copy>(
    read: impl Fn(*mut libc::c_void, c_int) -> c_int,
) -> Result<Option<Vec<T>>, LookupError> {
    let each = std::mem::size_of::<T>();
    let mut room = 64;
    for _ in 0..TRIES {
        let size = read(std::ptr::null_mut(), 0);
        if size <= 0 {
            return Ok(None);
        }
        let entries = size as usize / each + room;
        let bytes = c_int::try_from(entries * each)
            .map_err(|_| LookupError::Failed("a list too long to read".into()))?;
        let mut list: Vec<T> = Vec::with_capacity(entries);
        let got = read(list.as_mut_ptr().cast(), bytes);
        if got <= 0 {
            return Ok(None);
        }
        if got < bytes {
            // SAFETY: the system wrote `got` bytes of `T`s, fewer than the capacity.
            unsafe { list.set_len(got as usize / each) };
            return Ok(Some(list));
        }
        room *= 4;
    }
    Err(LookupError::Changing)
}
