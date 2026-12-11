//! The in-memory server's capabilities, one trait at a time: forwarding, the
//! directory, the mailbox.

use super::link::{carries, MemError};
use super::server::MemServerPath;
use crate::ids::{Cid, Cursor, DeviceId, Ttl};
use crate::messenger::Clock;
use crate::path::{
    Batch, Deposit, DeviceEntry, DeviceSet, Directory, ForwardOutcome, Forwarder, Listing, Mailbox,
};
use crate::plan::Presence;
use crate::wire::SealedEnvelope;

impl Forwarder for MemServerPath {
    type Error = MemError;

    async fn forward(
        &mut self,
        to: DeviceId,
        env: SealedEnvelope,
    ) -> Result<ForwardOutcome, MemError> {
        self.up()?;
        let live = self
            .server
            .0
            .borrow()
            .devices
            .get(&to)
            .filter(|d| carries(d.health))
            .map(|d| d.inbox.clone());
        if let Some(inbox) = live {
            inbox.borrow_mut().push(env.to_frame());
            return Ok(ForwardOutcome::Forwarded);
        }
        let ttl = env.header.ttl;
        self.server
            .deposit(to, env, ttl)
            .map(ForwardOutcome::Stored)
            .map_err(MemError::Refused)
    }
}

impl Directory for MemServerPath {
    type Error = MemError;

    /// No revocation list: the memory server keeps none.
    async fn devices(&mut self, cid: Cid) -> Result<Listing, MemError> {
        self.up()?;
        let state = self.server.0.borrow();
        let found = state.mailbox.0.borrow().devices(cid);
        let entries = found.into_iter().map(|(device, key)| DeviceEntry {
            device,
            key,
            presence: match state.devices.get(&device) {
                Some(d) if carries(d.health) => Presence::Online,
                _ => Presence::Offline,
            },
        });
        Ok(Listing {
            devices: DeviceSet(entries.collect()),
            revocations: None,
        })
    }
}

impl Mailbox for MemServerPath {
    type Error = MemError;

    async fn deposit(
        &mut self,
        to: DeviceId,
        env: SealedEnvelope,
        ttl: Option<Ttl>,
    ) -> Result<Deposit, MemError> {
        self.up()?;
        self.server.deposit(to, env, ttl).map_err(MemError::Refused)
    }

    async fn take(&mut self, after: Cursor, max: u32) -> Result<Batch, MemError> {
        self.up()?;
        let state = self.server.0.borrow();
        let now = state.clock.now();
        Ok(state
            .mailbox
            .take_at(now, state.limits.max_ttl_ms, self.device, after, max))
    }

    async fn ack(&mut self, up_to: Cursor) -> Result<(), MemError> {
        self.up()?;
        let state = self.server.0.borrow();
        state.mailbox.0.borrow_mut().ack(self.device, up_to);
        Ok(())
    }
}
