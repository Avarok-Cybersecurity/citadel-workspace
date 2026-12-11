//! `MailboxCore` behind a mutex: the mailbox store for a native,
//! multi-threaded server. Each operation holds the lock for its whole effect
//! and never across an await, so each is atomic.

use super::{Expired, MailboxCore, MailboxStore, Quota, StoreError};
use crate::ids::{Cid, Cursor, DeviceId, Instant};
use crate::path::{Batch, Deposit, DeviceKey};
use crate::wire::SealedEnvelope;
use alloc::string::ToString;
use alloc::vec::Vec;
use std::sync::{Arc, Mutex, MutexGuard};

/// Clones share one mailbox.
#[derive(Clone)]
pub struct SharedMailbox(Arc<Mutex<MailboxCore>>);

impl SharedMailbox {
    pub fn new(quota: Quota) -> Self {
        Self(Arc::new(Mutex::new(MailboxCore::new(quota))))
    }

    /// A poisoned lock means a panic mid-operation; refuse rather than guess.
    fn core(&self) -> Result<MutexGuard<'_, MailboxCore>, StoreError> {
        self.0
            .lock()
            .map_err(|_| StoreError::Io("the mailbox lock is poisoned".to_string()))
    }

    pub fn len(&self, dev: DeviceId) -> Result<usize, StoreError> {
        Ok(self.core()?.len(dev))
    }

    /// `dev` was revoked: its box and everything in it go (`MailboxCore::revoke`), and a
    /// deposit to it is then refused.
    pub fn revoke(&self, dev: DeviceId) -> Result<(), StoreError> {
        self.core()?.revoke(dev);
        Ok(())
    }
}

impl MailboxStore for SharedMailbox {
    async fn deposit(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        expires_at: Instant,
    ) -> Result<Deposit, StoreError> {
        self.core()?.deposit(to, env, expires_at)
    }

    async fn take(&self, dev: DeviceId, after: Cursor, max: u32) -> Result<Batch, StoreError> {
        Ok(self.core()?.take(dev, after, max))
    }

    async fn ack(&self, dev: DeviceId, up_to: Cursor) -> Result<(), StoreError> {
        self.core()?.ack(dev, up_to);
        Ok(())
    }

    async fn expire(&self, now: Instant, until: Instant) -> Result<Vec<Expired>, StoreError> {
        Ok(self.core()?.expire(now, until).expired)
    }

    async fn publish(&self, dev: DeviceId, key: DeviceKey) -> Result<(), StoreError> {
        self.core()?.publish(dev, key);
        Ok(())
    }

    async fn devices(&self, cid: Cid) -> Result<Vec<(DeviceId, DeviceKey)>, StoreError> {
        Ok(self.core()?.devices(cid))
    }
}
