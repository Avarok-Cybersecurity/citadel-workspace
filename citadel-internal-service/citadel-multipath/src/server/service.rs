//! The server side of `ServerPath`: one request from one authenticated
//! session in, one reply out. Pure decisions over four ports: the store, the
//! live sessions (`Router`), the notifier (`DepositNotifier`) and what decides
//! a published key is the publishing device's own (`KeyVerifier`).

use super::mailbox::{expires_at, Expired, MailboxLimits, MailboxStore};
use super::proto::{Answer, Conversation, Op, Refusal, ServerFrame};
use crate::ids::{Cid, Cursor, DeviceId, Instant};
use crate::messenger::Clock;
use crate::path::{DeviceEntry, DeviceKey, DeviceSet, ForwardOutcome, SignedRevocations};
use crate::plan::Presence;
use crate::wire::{Kind, SealedEnvelope};
use alloc::string::String;
use alloc::vec::Vec;

/// The server's live sessions, by device.
pub trait Router {
    fn online(&self, device: DeviceId) -> bool;
    /// Hand `frame` to `device`'s live session. False if it has none, or it
    /// would not take the frame.
    fn forward(&self, device: DeviceId, frame: Vec<u8>) -> bool;
    /// `session` fetched `cid`'s listing: it is told when the listing changes, for as long as
    /// that session lives (`notice::tell_watchers`).
    fn watch(&self, session: DeviceId, cid: Cid);
    /// The live sessions that fetched `cid`'s listing.
    fn watchers(&self, cid: Cid) -> Vec<DeviceId>;
}

/// What wakes a device that has no live session (part 3.4). The server's
/// alone: clients never push.
pub trait DepositNotifier {
    /// An item of `conversation` was deposited for `to`, which has no live
    /// session.
    async fn deposited(
        &self,
        to: DeviceId,
        up_to: Cursor,
        expires_at: Instant,
        conversation: Conversation,
    );
    /// `device` acked its mailbox through `up_to`.
    async fn acked(&self, device: DeviceId, up_to: Cursor);
}

/// A server with no notification subsystem says so. Never a default.
#[derive(Copy, Clone, Debug)]
pub struct NoDepositNotifier;

impl DepositNotifier for NoDepositNotifier {
    async fn deposited(&self, _: DeviceId, _: Cursor, _: Instant, _: Conversation) {}
    async fn acked(&self, _: DeviceId, _: Cursor) {}
}

/// Whether `key` is one `device` may publish: signed by the device's own key,
/// which its account's identity certified (part 3.6). The server's: a server
/// stores a key only when this says so, and the directory serves only such keys.
pub trait KeyVerifier {
    /// `Err` says why, for the publisher's refusal.
    async fn verify(&self, device: DeviceId, key: &DeviceKey) -> Result<(), String>;
    /// The revocation list `cid`'s identity signed and published, served with its directory:
    /// a sender checks the listed devices against it instead of trusting the list.
    async fn revocations(&self, cid: Cid) -> Option<SignedRevocations>;
}

pub struct Service<S, R, N, K, V> {
    pub store: S,
    pub router: R,
    pub notifier: N,
    pub clock: K,
    pub verifier: V,
    pub limits: MailboxLimits,
}

impl<S: MailboxStore, R: Router, N: DepositNotifier, K: Clock, V: KeyVerifier>
    Service<S, R, N, K, V>
{
    /// Answer `frame` from the session authenticated as `session`. `None` for
    /// a frame that is not a request: nothing to answer.
    pub async fn handle(&self, session: DeviceId, frame: &[u8]) -> Option<Vec<u8>> {
        let (id, op) = match ServerFrame::decode(frame) {
            Ok(ServerFrame::Request { id, op }) => (id, op),
            _ => return None,
        };
        let answer = self.answer(session, op).await;
        Some(ServerFrame::Reply { id, answer }.encode())
    }

    async fn answer(&self, session: DeviceId, op: Op) -> Result<Answer, Refusal> {
        match op {
            Op::Forward {
                to,
                env,
                conversation,
            } => {
                owned(session, to, &env)?;
                self.forward(to, env, conversation)
                    .await
                    .map(Answer::Forwarded)
            }
            Op::Deposit {
                to,
                env,
                ttl,
                conversation,
            } => {
                owned(session, to, &env)?;
                let deposit = self.store_for(to, env, ttl, conversation).await;
                deposit.map(Answer::Deposited)
            }
            Op::Devices { cid } => {
                self.router.watch(session, cid);
                let found = self.store.devices(cid).await.map_err(Refusal::Store)?;
                let entries = found.into_iter().map(|(device, key)| DeviceEntry {
                    device,
                    key,
                    presence: self.presence(device),
                });
                let revocations = self.verifier.revocations(cid).await;
                Ok(Answer::Devices(DeviceSet(entries.collect()), revocations))
            }
            Op::Take { after, max } => {
                self.expire().await?;
                let max = max.min(self.limits.max_take);
                let batch = self.store.take(session, after, max).await;
                batch.map(Answer::Taken).map_err(Refusal::Store)
            }
            Op::Ack { up_to } => {
                self.store
                    .ack(session, up_to)
                    .await
                    .map_err(Refusal::Store)?;
                self.notifier.acked(session, up_to).await;
                Ok(Answer::Acked)
            }
            Op::Publish { key } => {
                let max = self.limits.max_key_bytes;
                if key.0.len() as u64 > max {
                    return Err(Refusal::KeyTooLarge { max });
                }
                self.verifier
                    .verify(session, &key)
                    .await
                    .map_err(Refusal::KeyNotVouched)?;
                self.store
                    .publish(session, key)
                    .await
                    .map_err(Refusal::Store)?;
                super::notice::tell_watchers(&self.router, session.cid);
                Ok(Answer::Published)
            }
        }
    }

    /// Live if the device has a session that takes the frame; otherwise the
    /// server decides it is offline and deposits (M5).
    async fn forward(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        conversation: Conversation,
    ) -> Result<ForwardOutcome, Refusal> {
        if self.router.online(to)
            && self
                .router
                .forward(to, ServerFrame::Forwarded(env.clone()).encode())
        {
            return Ok(ForwardOutcome::Forwarded);
        }
        let ttl = env.header.ttl;
        self.store_for(to, env, ttl, conversation)
            .await
            .map(ForwardOutcome::Stored)
    }

    async fn store_for(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        ttl: Option<crate::ids::Ttl>,
        conversation: Conversation,
    ) -> Result<crate::path::Deposit, Refusal> {
        self.expire().await?;
        let at = expires_at(self.clock.now(), ttl, self.limits.max_ttl_ms);
        // A tombstone says only that a message expired unread: nothing to wake a device for,
        // and the message it replaces already woke it once.
        let tombstone = env.header.kind == Kind::Expired;
        let deposit = self
            .store
            .deposit(to, env, at)
            .await
            .map_err(Refusal::Store)?;
        if !tombstone && !self.router.online(to) {
            self.notifier
                .deposited(to, deposit.pointer.cursor, deposit.expires_at, conversation)
                .await;
        }
        Ok(deposit)
    }

    /// Purge what has expired. Each expired envelope leaves a receipt in its
    /// sender device's mailbox (part 3.3), held as long as the longest TTL;
    /// a sender that is connected is also told at once.
    pub async fn expire(&self) -> Result<Vec<Expired>, Refusal> {
        let now = self.clock.now();
        let expired = self
            .store
            .expire(now, now.plus(self.limits.max_ttl_ms))
            .await
            .map_err(Refusal::Store)?;
        for receipt in &expired {
            if self.router.online(receipt.from_device) {
                let frame = ServerFrame::Expired(*receipt).encode();
                self.router.forward(receipt.from_device, frame);
            }
        }
        Ok(expired)
    }

    fn presence(&self, device: DeviceId) -> Presence {
        if self.router.online(device) {
            Presence::Online
        } else {
            Presence::Offline
        }
    }
}

/// The envelope is this session's, to the device the operation names.
fn owned(session: DeviceId, to: DeviceId, env: &SealedEnvelope) -> Result<(), Refusal> {
    if env.header.from_device == session && env.header.to_device == to {
        Ok(())
    } else {
        Err(Refusal::NotYours)
    }
}
