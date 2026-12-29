//! The agent's own sockets: the ones that carry Citadel, the tunnel's own packets among them
//! (06 §6.4). They are made in the agent's reserved group, which is how the helper's firewall
//! knows them, and while a tunnel is on each is bound to the link the machine's default route
//! names, so no route of the tunnel's takes it.
//!
//! One whose traffic goes through the tunnel is made outside that group, so the firewall gives it
//! no way past the tunnel, and is bound to the tunnel's device. Its owner says which is which
//! ([`Way`]); a socket whose way changes is cut, and its owner makes another.
//!
//! Linux binds an unbound socket without privilege since 5.7, and only once: a socket whose
//! link went is replaced, as after any change of network.

pub mod kernel;
pub mod links;
mod open;
mod placing;

use std::collections::{HashMap, HashSet};
use std::io;
use std::os::fd::{AsFd, BorrowedFd};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Instant;

use crate::agent_group::holding;
use crate::restriction::{Block, Restriction};
use open::{cookie, open_sockets};
use placing::{bind_to, cut, place};

/// Which way a socket's traffic goes while a tunnel is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Way {
    /// By the machine's own link.
    Outside,
    Through,
}

/// Where a tunnel is.
#[derive(Debug, Default)]
enum Tunnel {
    #[default]
    None,
    /// Its routes may or may not be there yet.
    Opening,
    Up {
        device: String,
    },
}

#[derive(Debug)]
struct Own<K> {
    what: K,
    way: Way,
}

/// This process's own sockets, each with what it is for, and what is on around them.
#[derive(Debug)]
pub struct OwnSockets<K> {
    restriction: Mutex<Restriction>,
    /// By the kernel's number for each, which no later socket ever gets. Locked before `tunnel`.
    made: Mutex<HashMap<u64, Own<K>>>,
    tunnel: Mutex<Tunnel>,
}

impl<K> Default for OwnSockets<K> {
    fn default() -> Self {
        Self {
            restriction: Mutex::default(),
            made: Mutex::default(),
            tunnel: Mutex::default(),
        }
    }
}

/// Past this many, the ones that are closed are forgotten.
const SWEEP_AT: usize = 512;

impl<K> OwnSockets<K> {
    /// A block is on with no tunnel, so a socket needs only the group.
    pub fn blocked(&self, block: Block) {
        locked(&self.restriction).blocked(block);
    }

    /// Whether the network answers these sockets alone, or a tunnel does everyone else.
    pub fn restricted(&self) -> bool {
        locked(&self.restriction).is_on(Instant::now())
    }

    /// Runs `make`, which makes a socket of the agent's own that goes `way`.
    pub fn making(&self, way: Way, make: impl FnOnce()) -> io::Result<()> {
        match way {
            Way::Outside => holding(make),
            Way::Through => {
                make();
                Ok(())
            }
        }
    }

    /// That socket, before anything is sent on it. An error means it must not be used: `way_now`
    /// is another than the one it was made for, or the tunnel it goes through is not up yet.
    pub fn made(
        &self,
        socket: BorrowedFd<'_>,
        what: K,
        way: Way,
        way_now: impl FnOnce() -> Way,
    ) -> io::Result<()> {
        let mut made = locked(&self.made);
        if made.len() >= SWEEP_AT {
            let open: HashSet<u64> = open_sockets()?
                .iter()
                .filter_map(|s| cookie(s.as_fd()))
                .collect();
            made.retain(|c, _| open.contains(c));
        }
        // Under the lock: a change of ways either finds it in the list or is seen here.
        if way_now() != way {
            return Err(io::ErrorKind::NetworkUnreachable.into());
        }
        match (way, &*locked(&self.tunnel)) {
            (_, Tunnel::None) => {}
            (Way::Outside, Tunnel::Opening | Tunnel::Up { .. }) => place(socket)?,
            (Way::Through, Tunnel::Opening) => return Err(io::ErrorKind::NetworkUnreachable.into()),
            (Way::Through, Tunnel::Up { device }) => bind_to(socket, device)?,
        }
        let number = cookie(socket).ok_or_else(io::Error::last_os_error)?;
        made.insert(number, Own { what, way });
        Ok(())
    }

    /// Before the tunnel's routes exist: every own socket that goes `Outside`, open or yet to be
    /// made, keeps to the machine's own link, and every other is cut. Gives why an open one could
    /// not be bound: that one's packets go into the tunnel, never past it.
    pub fn turn_on(&self, way: impl Fn(&K) -> Way) -> io::Result<Vec<io::Error>> {
        let mut made = locked(&self.made);
        locked(&self.restriction).tunnel_begins();
        *locked(&self.tunnel) = Tunnel::Opening;
        go_over(&mut made, way, |way, socket| match way {
            Way::Outside => Keep::After(place(socket)),
            Way::Through => Keep::Cut,
        })
    }

    /// The tunnel carries packets, on `device`.
    pub fn is_up(&self, device: &str) {
        let device = device.to_owned();
        *locked(&self.tunnel) = Tunnel::Up { device };
    }

    /// What goes which way changed: every open socket that goes the other way is cut.
    pub fn ways_changed(&self, way: impl Fn(&K) -> Way) -> io::Result<()> {
        let mut made = locked(&self.made);
        go_over(&mut made, way, |_, _| Keep::After(Ok(()))).map(drop)
    }

    /// The helper refused the tunnel this was turned on for.
    pub fn tunnel_refused(&self) {
        locked(&self.restriction).tunnel_refused();
        *locked(&self.tunnel) = Tunnel::None;
    }

    /// Once nothing of a tunnel's or a block's is left. A socket already bound stays so, and what
    /// went through the tunnel is cut.
    pub fn turn_off(&self, way: impl Fn(&K) -> Way) -> io::Result<()> {
        let mut made = locked(&self.made);
        locked(&self.restriction).over();
        *locked(&self.tunnel) = Tunnel::None;
        let done = go_over(&mut made, way, |way, _| match way {
            Way::Outside => Keep::After(Ok(())),
            Way::Through => Keep::Cut,
        });
        done.map(drop)
    }
}

/// What becomes of an open socket.
enum Keep {
    /// It is kept, whatever this gave.
    After(io::Result<()>),
    Cut,
}

/// Does what `keep` says with every open socket of `made` that goes the way it did, cuts every
/// other, and gives what went wrong with those that are kept.
fn go_over<K>(
    made: &mut HashMap<u64, Own<K>>,
    way: impl Fn(&K) -> Way,
    keep: impl Fn(Way, BorrowedFd<'_>) -> Keep,
) -> io::Result<Vec<io::Error>> {
    let mut wrong = Vec::new();
    for socket in open_sockets()? {
        let socket = socket.as_fd();
        let Some(number) = cookie(socket) else {
            continue;
        };
        let Some(own) = made.get(&number) else {
            continue;
        };
        let kept = match own.way == way(&own.what) {
            true => keep(own.way, socket),
            false => Keep::Cut,
        };
        match kept {
            Keep::After(done) => wrong.extend(done.err()),
            Keep::Cut => {
                cut(socket)?;
                made.remove(&number);
            }
        }
    }
    Ok(wrong)
}

fn locked<T>(one: &Mutex<T>) -> MutexGuard<'_, T> {
    one.lock().unwrap_or_else(PoisonError::into_inner)
}
