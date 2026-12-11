//! An in-memory server: device directory, presence, relay and mailbox.
//!
//! The mailbox is `MailboxCore`, the same rules a real server's store keeps.

use super::link::{carries, Inbox, MemError};
use super::mailbox::MemMailbox;
use super::store::MemClock;
use crate::ids::{DeviceId, Instant, Ttl};
use crate::link::{Frame, FrameLink, LinkHealth};
use crate::messenger::Clock;
use crate::path::{Deposit, DeviceKey, Forwarder};
use crate::server::{MailboxLimits, StoreError};
use crate::wire::SealedEnvelope;
use alloc::collections::BTreeMap;
use alloc::rc::Rc;
use core::cell::RefCell;

pub(super) struct Device {
    pub(super) health: LinkHealth,
    pub(super) inbox: Rc<RefCell<Inbox>>,
}

pub(super) struct State {
    pub(super) limits: MailboxLimits,
    pub(super) clock: MemClock,
    pub(super) devices: BTreeMap<DeviceId, Device>,
    pub(super) mailbox: MemMailbox,
}

/// The server. Clones share it.
#[derive(Clone)]
pub struct MemServer(pub(super) Rc<RefCell<State>>);

/// One device's connection to the server.
pub struct MemServerPath {
    pub(super) server: MemServer,
    pub(super) device: DeviceId,
}

impl MemServer {
    /// Every deposit is clamped to `limits.max_ttl_ms` (M2) and held to
    /// `limits.quota`.
    pub fn new(limits: MailboxLimits, clock: MemClock) -> Self {
        Self(Rc::new(RefCell::new(State {
            limits,
            clock,
            devices: BTreeMap::new(),
            mailbox: MemMailbox::new(limits.quota),
        })))
    }

    /// Register a device and connect it. A device already registered keeps
    /// its mailbox: this is a reconnect.
    pub fn register(&self, device: DeviceId, key: DeviceKey) -> MemServerPath {
        let mut state = self.0.borrow_mut();
        state.mailbox.0.borrow_mut().publish(device, key);
        let dev = state.devices.entry(device).or_insert_with(|| Device {
            health: LinkHealth::Up { rtt_ms: 1 },
            inbox: Rc::default(),
        });
        dev.health = LinkHealth::Up { rtt_ms: 1 };
        drop(state);
        MemServerPath {
            server: self.clone(),
            device,
        }
    }

    /// A device's link to the server changes. Going down loses what was in
    /// flight to it, and makes it offline (M5).
    pub fn set_link(&self, device: DeviceId, health: LinkHealth) {
        let mut state = self.0.borrow_mut();
        let Some(dev) = state.devices.get_mut(&device) else {
            return;
        };
        dev.health = health;
        let mut inbox = dev.inbox.borrow_mut();
        if !carries(health) {
            inbox.queue.clear();
        }
        inbox.wake();
    }

    pub fn link_health(&self, device: DeviceId) -> LinkHealth {
        self.0
            .borrow()
            .devices
            .get(&device)
            .map_or(LinkHealth::Down { since: Instant(0) }, |d| d.health)
    }

    pub fn mailbox_len(&self, device: DeviceId) -> usize {
        self.0.borrow().mailbox.len(device)
    }

    pub fn mailbox(&self) -> MemMailbox {
        self.0.borrow().mailbox.clone()
    }

    pub(super) fn deposit(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        ttl: Option<Ttl>,
    ) -> Result<Deposit, StoreError> {
        let state = self.0.borrow();
        let now = state.clock.now();
        state
            .mailbox
            .deposit_at(now, state.limits.max_ttl_ms, to, env, ttl)
    }
}

impl MemServerPath {
    pub(super) fn up(&self) -> Result<(), MemError> {
        if carries(self.health()) {
            Ok(())
        } else {
            Err(MemError::Down)
        }
    }

    pub fn try_recv(&mut self) -> Option<Frame> {
        let state = self.server.0.borrow();
        let inbox = state.devices.get(&self.device)?.inbox.clone();
        drop(state);
        let frame = inbox.borrow_mut().queue.pop_front();
        frame
    }
}

impl FrameLink for MemServerPath {
    type Error = MemError;

    /// A raw frame to the server is forwarded to whoever it is addressed to.
    async fn send(&mut self, frame: Frame) -> Result<(), MemError> {
        let env = SealedEnvelope::from_frame(&frame).map_err(|_| MemError::Down)?;
        self.forward(env.header.to_device, env).await.map(|_| ())
    }

    async fn recv(&mut self) -> Result<Frame, MemError> {
        let inbox = self
            .server
            .0
            .borrow()
            .devices
            .get(&self.device)
            .map(|d| d.inbox.clone());
        let Some(inbox) = inbox else {
            return Err(MemError::Down);
        };
        let server = self.server.clone();
        let device = self.device;
        Inbox::pop(&inbox, move || {
            server
                .0
                .borrow()
                .devices
                .get(&device)
                .is_some_and(|d| carries(d.health))
        })
        .await
    }

    fn health(&self) -> LinkHealth {
        let state = self.server.0.borrow();
        state
            .devices
            .get(&self.device)
            .map_or(LinkHealth::Down { since: Instant(0) }, |d| d.health)
    }
}
