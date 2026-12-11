//! Putting one outbox entry on whichever path `plan()` picks.

use super::send::{Outcome, Route};
use super::{Clock, Entropy, Messenger};
use crate::ids::{Cid, DeviceId, Seq, Ttl};
use crate::link::{FrameLink, LinkError, LinkHealth};
use crate::outbox::OutboxStore;
use crate::path::{DeviceEntry, Directory, ForwardOutcome, Forwarder, Listing, Mailbox, PeerPath};
use crate::plan::{plan, Plan, Presence};
use crate::state::{AccountState, DeviceCrypto};
use crate::wire::SealedEnvelope;

impl<S, P, A, C, K, O> Messenger<S, P, A, C, K, O>
where
    S: FrameLink + Directory,
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    /// The devices of `cid` as the server lists them now, with the revocation list it holds;
    /// the cached listing only while the server cannot be asked. A send judges these, so a
    /// device revoked or added since the cache filled is seen at once.
    pub(super) async fn fresh_listing(&mut self, cid: Cid) -> Option<Listing> {
        self.refresh_directory(cid).await;
        self.directory.get(&cid).cloned()
    }

    /// Ask the server for `cid`'s devices now, if it is reachable.
    pub async fn refresh_directory(&mut self, cid: Cid) -> bool {
        if matches!(self.server.health(), LinkHealth::Down { .. }) {
            return false;
        }
        match self.server.devices(cid).await {
            Ok(set) => {
                self.directory.insert(cid, set);
                true
            }
            Err(_) => false,
        }
    }
}

impl<S, P, A, C, K, O> Messenger<S, P, A, C, K, O>
where
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    pub(super) fn entry_for(&self, device: DeviceId) -> Option<&DeviceEntry> {
        self.directory
            .get(&device.cid)?
            .devices
            .0
            .iter()
            .find(|e| e.device == device)
    }

    /// Unknown presence counts as offline: the mailbox holds what a live forward
    /// would have lost, and the server may still forward it.
    fn presence(&self, device: DeviceId) -> Presence {
        self.entry_for(device)
            .map_or(Presence::Offline, |e| e.presence)
    }
}

impl<S, P, A, C, K, O> Messenger<S, P, A, C, K, O>
where
    S: FrameLink + Forwarder + Mailbox,
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    /// One attempt to move `env` toward `to`. Nothing here removes it from
    /// the outbox; only the recipient's ack or its expiry does.
    pub(super) async fn put_on_path(
        &mut self,
        to: DeviceId,
        env: SealedEnvelope,
        ttl: Option<Ttl>,
    ) -> Outcome {
        let peer = self.peers.get(&to).map(|p| p.health());
        match plan(peer, self.server.health(), self.presence(to)) {
            Plan::Direct => match self.peers.get_mut(&to) {
                Some(path) => match path.send(env.to_frame()).await {
                    Ok(()) => Outcome::Sent(Route::Direct),
                    Err(e) => Outcome::Retrying { down: e.is_down() },
                },
                None => Outcome::Held,
            },
            Plan::Forward => match self.server.forward(to, env).await {
                Ok(ForwardOutcome::Forwarded) => Outcome::Sent(Route::Forward),
                Ok(ForwardOutcome::Stored(deposit)) => Outcome::Stored(deposit),
                Err(e) => Outcome::Retrying { down: e.is_down() },
            },
            Plan::Mailbox => match self.server.deposit(to, env, ttl).await {
                Ok(deposit) => Outcome::Stored(deposit),
                Err(e) => Outcome::Retrying { down: e.is_down() },
            },
            Plan::Hold => Outcome::Held,
        }
    }

    /// (Re)send the outbox entry at `key` and schedule its next attempt.
    pub(super) async fn dispatch(&mut self, key: (DeviceId, Seq)) -> Option<Outcome> {
        let entry = self.outbox.get(&key)?.clone();
        let now = self.env.now();
        let ttl = entry
            .expiry
            .as_ref()
            .map(|x| Ttl(x.at.0.saturating_sub(now.0)));
        let outcome = self.put_on_path(key.0, entry.env, ttl).await;
        if outcome != Outcome::Held {
            self.outbox.attempted(&key, now, &self.limits.retry);
        }
        Some(outcome)
    }
}
