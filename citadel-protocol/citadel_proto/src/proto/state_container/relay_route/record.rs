//! What a server remembers of the accept that forged a pair's routes, and of the connections the
//! routes carried: enough to tell a disconnect that provably ends an earlier connection of the
//! pair from one that ends the connection the routes carry now.
//!
//! Only proof makes a disconnect a leftover. A connection the record never saw end or be
//! replaced is not known to be earlier, so its disconnect is honoured: a swallowed disconnect is
//! never relayed to the other end, which then keeps a link its peer has ended.

use super::super::VirtualConnection;
use crate::proto::disconnect_tracker::DisconnectToken;
use crate::proto::remote::Ticket;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// Earlier connections remembered per pair. A leftover trails its connection's end by moments,
/// in which a pair opens a handful of connections at most.
const EARLIER_KEPT: usize = 8;

/// What a server records of the accept that forged a pair's routes: its ticket, whether a key
/// exchange has completed on the routes since, the connection they carry, and the connections
/// of the pair known to have ended or been replaced before it. One record is shared by the
/// pair's two routes.
#[derive(Clone)]
pub struct ForgedRoute {
    by: Ticket,
    completed: Arc<AtomicBool>,
    carries: Arc<Mutex<Carries>>,
    earlier: Arc<Mutex<Vec<Ticket>>>,
}

// By hand: the browser build's `Mutex` has no `Debug`.
impl std::fmt::Debug for ForgedRoute {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ForgedRoute")
            .field("by", &self.by)
            .field("completed", &self.completed.load(Ordering::SeqCst))
            .field("carries", &*self.carries.lock())
            .field("earlier", &*self.earlier.lock())
            .finish()
    }
}

/// What forged a pair's routes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ForgedBy {
    /// An accept of a connect request: the connection it is for is still to be exchanged.
    Accept,
    /// A resumed link, whose connection was exchanged before these routes existed.
    Resume,
}

/// The P2P connection a pair's routes carry, as far as the server has seen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Carries {
    /// None yet: the accept's key exchange has not reached its `Stage1`.
    NextExchange,
    /// One the server never saw exchanged (a resumed link's).
    Unseen,
    /// The one the last key exchange on the routes agreed, echoed in its `Stage1`.
    Connection(Ticket),
}

fn remember(earlier: &mut Vec<Ticket>, connection: Ticket) {
    if earlier.contains(&connection) {
        return;
    }
    if earlier.len() == EARLIER_KEPT {
        earlier.remove(0);
    }
    earlier.push(connection);
}

impl ForgedRoute {
    /// The record for routes an accept (or resume) on `ticket` forges over `previous`, the route
    /// there now. A live route keeps its record: the link or exchange on it is not this accept's.
    /// Over an ended one the record starts anew, knowing every connection the ended one carried
    /// or saw end as earlier than whatever these routes will carry.
    pub(crate) fn forged<R: Ratchet>(
        ticket: Ticket,
        previous: Option<&VirtualConnection<R>>,
        by: ForgedBy,
    ) -> Self {
        let carries = match by {
            ForgedBy::Accept => Carries::NextExchange,
            ForgedBy::Resume => Carries::Unseen,
        };
        let previous_record = previous.and_then(|route| route.forged.as_ref());
        if let Some(kept) = previous
            .filter(|route| route.is_active.load(Ordering::SeqCst))
            .and(previous_record)
        {
            return kept.clone();
        }
        let mut earlier =
            previous_record.map_or_else(Vec::new, |ended| ended.earlier.lock().clone());
        if let Some(Carries::Connection(carried)) =
            previous_record.map(|ended| *ended.carries.lock())
        {
            remember(&mut earlier, carried);
        }
        ForgedRoute {
            by: ticket,
            completed: Arc::new(AtomicBool::new(false)),
            carries: Arc::new(Mutex::new(carries)),
            earlier: Arc::new(Mutex::new(earlier)),
        }
    }

    /// A key exchange on these routes agreed `connection` (the id its `Stage1` echoes). One it
    /// replaces is earlier from now on.
    pub(crate) fn carry(&self, connection: Ticket) {
        let mut carries = self.carries.lock();
        if let Carries::Connection(replaced) = *carries {
            if replaced != connection {
                remember(&mut self.earlier.lock(), replaced);
            }
        }
        *carries = Carries::Connection(connection);
    }

    /// A disconnect naming `token` was honoured on these routes: its connection has ended.
    pub(crate) fn ended(&self, token: &DisconnectToken) {
        remember(&mut self.earlier.lock(), token.connection_id);
    }

    /// Whether `token` provably names a connection earlier than the one these routes carry: one
    /// the record saw end or be replaced. Any other is honoured, whatever the routes carry.
    pub(super) fn carries_other_than(&self, token: &DisconnectToken) -> bool {
        let carried = *self.carries.lock();
        carried != Carries::Connection(token.connection_id)
            && self.earlier.lock().contains(&token.connection_id)
    }

    /// The ticket of the accept these routes were forged for.
    pub(crate) fn by(&self) -> Ticket {
        self.by
    }

    /// A key exchange reached its last stage on these routes.
    pub(crate) fn complete(&self) {
        self.completed.store(true, Ordering::SeqCst);
    }

    /// Whether `refused` refuses the exchange these routes were forged for, before any completed.
    pub(super) fn refused_by(&self, refused: Ticket) -> bool {
        !self.completed.load(Ordering::SeqCst) && self.by == refused
    }
}
