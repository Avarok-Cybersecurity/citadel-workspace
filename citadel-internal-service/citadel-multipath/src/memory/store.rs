//! In-memory account state, outbox store, clock and id source.

use crate::ids::{DeviceId, Instant, MessageId, Seq};
use crate::messenger::{Clock, Entropy};
use crate::outbox::{OutboxEntry, OutboxStore};
use crate::state::{Account, AccountState, StateError, Version, Versioned};
use alloc::collections::BTreeMap;
use alloc::rc::Rc;
use alloc::string::String;
use alloc::vec::Vec;
use core::cell::{Cell, RefCell};

/// One account record, shared by every device of the account that holds a clone.
#[derive(Clone, Default)]
pub struct MemAccountState(Rc<RefCell<Versioned<Account>>>);

impl AccountState for MemAccountState {
    async fn load(&self) -> Result<Versioned<Account>, StateError> {
        Ok(self.0.borrow().clone())
    }

    async fn commit(&self, expect: Version, next: Account) -> Result<Version, StateError> {
        let mut stored = self.0.borrow_mut();
        if stored.version != expect {
            return Err(StateError::Conflict);
        }
        let version = Version(expect.0 + 1);
        *stored = Versioned {
            version,
            value: next,
        };
        Ok(version)
    }
}

/// One row per entry, keyed by (recipient device, seq).
#[derive(Clone, Default)]
pub struct MemOutboxStore(Rc<RefCell<BTreeMap<(DeviceId, Seq), OutboxEntry>>>);

impl MemOutboxStore {
    pub fn rows(&self) -> usize {
        self.0.borrow().len()
    }
}

impl OutboxStore for MemOutboxStore {
    async fn put(&self, entry: &OutboxEntry) -> Result<(), String> {
        self.0.borrow_mut().insert(entry.key(), entry.clone());
        Ok(())
    }

    async fn remove_up_to(&self, to: DeviceId, up_to: Seq) -> Result<(), String> {
        self.0
            .borrow_mut()
            .retain(|(dev, seq), _| *dev != to || *seq > up_to);
        Ok(())
    }

    async fn remove(&self, to: DeviceId, seq: Seq) -> Result<(), String> {
        self.0.borrow_mut().remove(&(to, seq));
        Ok(())
    }

    async fn list(&self) -> Result<Vec<OutboxEntry>, String> {
        Ok(self.0.borrow().values().cloned().collect())
    }
}

/// A clock the test moves by hand. Clones share it.
#[derive(Clone, Default)]
pub struct MemClock(Rc<Cell<Instant>>);

impl MemClock {
    pub fn advance(&self, ms: u64) {
        self.0.set(self.0.get().plus(ms));
    }
}

impl Clock for MemClock {
    fn now(&self) -> Instant {
        self.0.get()
    }
}

/// A clock plus a deterministic id counter, distinct per `stream`. A device
/// that restarts must take a new stream, or it would mint its old ids again.
///
/// Ids from a counter are unique but guessable, which is fine in memory and
/// wrong anywhere else: production ids come from a CSPRNG.
pub struct MemEnv {
    pub clock: MemClock,
    stream: u32,
    counter: u64,
}

impl MemEnv {
    pub fn new(clock: MemClock, stream: u32) -> Self {
        Self {
            clock,
            stream,
            counter: 0,
        }
    }
}

impl Clock for MemEnv {
    fn now(&self) -> Instant {
        self.clock.now()
    }
}

impl Entropy for MemEnv {
    fn message_id(&mut self) -> MessageId {
        self.counter += 1;
        let mut id = [0u8; 16];
        id[..4].copy_from_slice(&self.stream.to_be_bytes());
        id[8..].copy_from_slice(&self.counter.to_be_bytes());
        MessageId(id)
    }
}
