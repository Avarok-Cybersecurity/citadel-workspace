//! The mailbox store in memory: `MailboxCore` behind a shared cell, and one
//! device's link-free view of it as a `Mailbox`.

use super::link::MemError;
use super::store::MemClock;
use crate::ids::{Cid, Cursor, DeviceId, Instant, Ttl};
use crate::messenger::Clock;
use crate::path::{Batch, Deposit, DeviceKey, Mailbox};
use crate::server::{expires_at, Expired, MailboxCore, MailboxStore, Quota, StoreError};
use crate::wire::SealedEnvelope;
use alloc::rc::Rc;
use alloc::vec::Vec;
use core::cell::RefCell;

/// Clones share one mailbox.
#[derive(Clone)]
pub struct MemMailbox(pub(crate) Rc<RefCell<MailboxCore>>);

impl MemMailbox {
    pub fn new(quota: Quota) -> Self {
        Self(Rc::new(RefCell::new(MailboxCore::new(quota))))
    }

    pub fn len(&self, dev: DeviceId) -> usize {
        self.0.borrow().len(dev)
    }

    pub fn is_empty(&self) -> bool {
        self.0.borrow().is_empty()
    }

    /// `device`'s own mailbox, reached with no link: deposits are clamped to
    /// `max_ttl_ms` (M2) on `clock`, and what has expired goes before any
    /// deposit or take, as on a server.
    pub fn for_device(
        &self,
        device: DeviceId,
        clock: MemClock,
        max_ttl_ms: u64,
    ) -> MemDeviceMailbox {
        MemDeviceMailbox {
            mailbox: self.clone(),
            device,
            clock,
            max_ttl_ms,
        }
    }

    pub(super) fn deposit_at(
        &self,
        now: Instant,
        max_ttl_ms: u64,
        to: DeviceId,
        env: SealedEnvelope,
        ttl: Option<Ttl>,
    ) -> Result<Deposit, StoreError> {
        let mut core = self.0.borrow_mut();
        core.expire(now, now.plus(max_ttl_ms));
        core.deposit(to, env, expires_at(now, ttl, max_ttl_ms))
    }

    pub(super) fn take_at(
        &self,
        now: Instant,
        max_ttl_ms: u64,
        dev: DeviceId,
        after: Cursor,
        max: u32,
    ) -> Batch {
        let mut core = self.0.borrow_mut();
        core.expire(now, now.plus(max_ttl_ms));
        core.take(dev, after, max)
    }
}

/// One device's mailbox and nothing else: no link, no directory, no
/// forwarding. Clones share the mailbox.
#[derive(Clone)]
pub struct MemDeviceMailbox {
    mailbox: MemMailbox,
    device: DeviceId,
    clock: MemClock,
    max_ttl_ms: u64,
}

impl Mailbox for MemDeviceMailbox {
    type Error = MemError;

    async fn deposit(
        &mut self,
        to: DeviceId,
        env: SealedEnvelope,
        ttl: Option<Ttl>,
    ) -> Result<Deposit, MemError> {
        let now = self.clock.now();
        self.mailbox
            .deposit_at(now, self.max_ttl_ms, to, env, ttl)
            .map_err(MemError::Refused)
    }

    async fn take(&mut self, after: Cursor, max: u32) -> Result<Batch, MemError> {
        let now = self.clock.now();
        Ok(self
            .mailbox
            .take_at(now, self.max_ttl_ms, self.device, after, max))
    }

    async fn ack(&mut self, up_to: Cursor) -> Result<(), MemError> {
        self.mailbox.0.borrow_mut().ack(self.device, up_to);
        Ok(())
    }
}

impl MailboxStore for MemMailbox {
    async fn deposit(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        expires_at: Instant,
    ) -> Result<Deposit, StoreError> {
        self.0.borrow_mut().deposit(to, env, expires_at)
    }

    async fn take(&self, dev: DeviceId, after: Cursor, max: u32) -> Result<Batch, StoreError> {
        Ok(self.0.borrow().take(dev, after, max))
    }

    async fn ack(&self, dev: DeviceId, up_to: Cursor) -> Result<(), StoreError> {
        self.0.borrow_mut().ack(dev, up_to);
        Ok(())
    }

    async fn expire(&self, now: Instant, until: Instant) -> Result<Vec<Expired>, StoreError> {
        Ok(self.0.borrow_mut().expire(now, until).expired)
    }

    async fn publish(&self, dev: DeviceId, key: DeviceKey) -> Result<(), StoreError> {
        self.0.borrow_mut().publish(dev, key);
        Ok(())
    }

    async fn devices(&self, cid: Cid) -> Result<Vec<(DeviceId, DeviceKey)>, StoreError> {
        Ok(self.0.borrow().devices(cid))
    }
}

/// A key check that takes every key: for tests about delivery, where whose key it is is not on
/// trial. A real server checks the SDK's `PublishedMailboxKey` (part 3.6); a test of that check
/// uses a verifier that refuses.
#[derive(Copy, Clone, Debug, Default)]
pub struct AnyKey;

impl crate::server::KeyVerifier for AnyKey {
    async fn verify(
        &self,
        _: crate::ids::DeviceId,
        _: &crate::path::DeviceKey,
    ) -> Result<(), alloc::string::String> {
        Ok(())
    }
    /// Serves no revocation list: an account here never published one.
    async fn revocations(&self, _: crate::ids::Cid) -> Option<crate::path::SignedRevocations> {
        None
    }
}
