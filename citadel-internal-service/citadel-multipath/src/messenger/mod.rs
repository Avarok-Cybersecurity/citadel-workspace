//! The messenger: routing, fan-out and end-to-end reliability (part 2.5).
//!
//! It owns no receive loop and no timer. A driver feeds it frames
//! (`on_frame`), notices (`on_notice`) and the passage of time (`tick`); every
//! decision it makes is a function of those inputs and the paths' health, so
//! a test drives it step by step on a deterministic clock.

mod ack;
mod dispatch;
mod notice;
mod outcome;
mod recv;
mod send;
mod tick;

pub use notice::{Instruction, Notice};
pub use recv::{Inbound, RecvError};
pub use send::{Body, Outcome, Report, Route, SendError, SendOpts};
pub use tick::Event;

use crate::ids::{Cid, Cursor, DeviceId, Instant, MessageId, Seq};
use crate::inbox::Inbox;
use crate::outbox::{Outbox, OutboxStore, RetryPolicy};
use crate::path::{Listing, PeerPath};
use crate::state::{Account, AccountState, DeviceCrypto, StateError, Versioned};
use alloc::collections::BTreeMap;
use alloc::string::String;

/// The caller's clock. Only differences between readings matter.
pub trait Clock {
    fn now(&self) -> Instant;
}

/// Where message ids come from: 16 bytes from a CSPRNG in production.
pub trait Entropy {
    fn message_id(&mut self) -> MessageId;
}

/// Every limit the messenger enforces. No defaults (PCND).
#[derive(Copy, Clone, Debug)]
pub struct Limits {
    pub retry: RetryPolicy,
    /// Envelopes waiting for an ack, across every recipient device.
    pub outbox_cap: usize,
    /// Recipient devices one send seals a copy for, across every member of a group.
    pub max_recipients: usize,
    /// Message bytes those envelopes hold (each copy's plaintext body), across every device.
    pub outbox_bytes_cap: u64,
    /// Envelopes held behind gaps, across every sender device.
    pub inbox_cap: usize,
    /// Items asked for per mailbox `take`.
    pub take_batch: u32,
    /// Compare-and-swap attempts on the account before giving up.
    pub commit_attempts: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub enum OpenError {
    State(StateError),
    Store(String),
}

pub struct Messenger<S, P, A, C, K, O> {
    me: DeviceId,
    limits: Limits,
    server: S,
    peers: BTreeMap<DeviceId, P>,
    account: A,
    /// The last account version this device committed or loaded.
    cached: Versioned<Account>,
    crypto: C,
    env: K,
    store: O,
    outbox: Outbox,
    inbox: Inbox,
    directory: BTreeMap<Cid, Listing>,
    /// Mailbox items taken but not yet acked to the server, and what each waits on.
    taken: BTreeMap<Cursor, Waits>,
    mailbox_acked: Cursor,
    /// Acks owed to senders, the highest seq each: sent by `flush_acks`, so a path that
    /// can only reach the mailbox (the wake path) still keeps what it took. Durable in the
    /// account (`Account::owed_acks`), so an owed ack outlives the process that owed it.
    owed: BTreeMap<DeviceId, Seq>,
    /// Acks sent since the account last recorded owed ones; the next record drops them.
    flushed: BTreeMap<DeviceId, Seq>,
}

/// What a taken mailbox item waits on before the mailbox may be acked past it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Waits {
    Nothing,
    /// The caller's commit of this sender's stream up to this seq.
    Commit(DeviceId, Seq),
    /// The caller's keeping of this expiry receipt (`keep_expired`).
    Receipt(DeviceId, MessageId),
}

impl<S, P, A, C, K, O> Messenger<S, P, A, C, K, O>
where
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    /// Open this device's messenger, resuming the durable outbox and frontiers.
    pub async fn open(
        limits: Limits,
        server: S,
        account: A,
        crypto: C,
        env: K,
        store: O,
    ) -> Result<Self, OpenError> {
        let me = crypto.device();
        let cached = account.load().await.map_err(OpenError::State)?;
        let loaded = &cached.value;
        let frontiers = loaded
            .delivered
            .iter()
            .filter(|((to, _), _)| *to == me)
            .map(|((_, from), seq)| (*from, *seq));
        let inbox = Inbox::new(limits.inbox_cap, frontiers);
        let mut outbox = Outbox::new(limits.outbox_cap, limits.outbox_bytes_cap);
        for entry in store.list().await.map_err(OpenError::Store)? {
            // A resumed outbox larger than the cap is kept whole: dropping any
            // of it would leave a gap the recipient waits on forever.
            if let Err(refusal) = outbox.insert(entry.clone()) {
                return Err(OpenError::Store(alloc::format!(
                    "resuming {:?}: {refusal:?}",
                    entry.key()
                )));
            }
        }
        let mailbox_acked = loaded.cursors.get(&me).copied().unwrap_or_default();
        let owed = loaded
            .owed_acks
            .iter()
            .filter(|((to, _), _)| *to == me)
            .map(|((_, from), seq)| (*from, *seq))
            .collect();
        Ok(Self {
            me,
            limits,
            server,
            peers: BTreeMap::new(),
            account,
            cached: cached.clone(),
            crypto,
            env,
            store,
            outbox,
            inbox,
            directory: BTreeMap::new(),
            taken: BTreeMap::new(),
            mailbox_acked,
            owed,
            flushed: BTreeMap::new(),
        })
    }

    pub fn device(&self) -> DeviceId {
        self.me
    }

    /// Envelopes still waiting for their recipient's ack.
    pub fn pending(&self) -> usize {
        self.outbox.len()
    }

    /// A peer path to one device came into being. Anything waiting for that
    /// device becomes due now.
    pub fn add_peer(&mut self, path: P) {
        let now = self.env.now();
        self.peers.insert(path.device(), path);
        self.outbox.wake_all(now);
    }

    /// The server path came back: everything waiting is due now, not at its backed-off time.
    pub fn server_reconnected(&mut self) {
        let now = self.env.now();
        self.outbox.wake_all(now);
    }

    pub fn remove_peer(&mut self, device: DeviceId) -> Option<P> {
        self.peers.remove(&device)
    }

    pub fn peer_mut(&mut self, device: DeviceId) -> Option<&mut P> {
        self.peers.get_mut(&device)
    }

    pub fn server_mut(&mut self) -> &mut S {
        &mut self.server
    }
}
