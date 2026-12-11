//! The wake path: a notice points into this device's mailbox; take what it
//! points at, hand it up, and ack the mailbox only once it is committed.

use super::recv::{Inbound, RecvError};
use super::{Clock, Entropy, Messenger, Waits};
use crate::ids::{Cursor, DeviceId, Instant, MessageId};
use crate::link::LinkError;
use crate::outbox::OutboxStore;
use crate::path::{Held, Mailbox, PeerPath, SealedNotice};
use crate::state::{AccountState, DeviceCrypto};
use crate::wire::decode_versioned;
use alloc::vec::Vec;
use minicbor::{Decode, Encode};

#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum Instruction {
    #[n(0)]
    Fetch {
        #[n(0)]
        up_to: Cursor,
    },
    #[n(1)]
    Ring {
        #[n(0)]
        call: [u8; 16],
        #[n(1)]
        expires_at: Instant,
    },
    #[n(2)]
    Revoke {
        #[n(0)]
        ids: Vec<MessageId>,
    },
}

/// The opened notice. The preview is sealed and shown by the device; this
/// crate carries it without reading it.
#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct Notice {
    #[n(0)]
    pub instruction: Instruction,
    #[n(1)]
    pub preview: Option<Vec<u8>>,
}

impl Notice {
    pub fn encode(&self) -> Vec<u8> {
        crate::wire::encode_versioned(self)
    }
}

impl<S, P, A, C, K, O> Messenger<S, P, A, C, K, O>
where
    S: Mailbox,
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    /// Open a notice and act on it. `Ring` and `Revoke` are the caller's to
    /// act on and come back as they are; `Fetch` takes from the mailbox. Needs only the
    /// mailbox: acks owed to senders wait for `flush_acks`.
    pub async fn on_notice(
        &mut self,
        notice: &SealedNotice,
    ) -> Result<(Notice, Inbound), RecvError> {
        let plain = self.crypto.open_notice(notice).map_err(RecvError::Crypto)?;
        let notice: Notice = decode_versioned(&plain).map_err(RecvError::Wire)?;
        let inbound = match notice.instruction {
            Instruction::Fetch { .. } => self.fetch_mailbox().await?,
            _ => Inbound::default(),
        };
        Ok((notice, inbound))
    }

    /// Take everything waiting in this device's mailbox. Also the steady path
    /// for a device that connects normally (part 3.4, step 4).
    pub async fn fetch_mailbox(&mut self) -> Result<Inbound, RecvError> {
        let mut inbound = Inbound::default();
        let mut after = self
            .taken
            .keys()
            .next_back()
            .copied()
            .unwrap_or(self.mailbox_acked);
        loop {
            let batch = self
                .server
                .take(after, self.limits.take_batch)
                .await
                .map_err(|e| RecvError::Server { down: e.is_down() })?;
            if batch.0.is_empty() {
                break;
            }
            for (cursor, held) in batch.0 {
                after = after.max(cursor);
                let waits_on = match held {
                    Held::Envelope(env) => self.accept_envelope(&env, &mut inbound).await?,
                    Held::Expired(receipt) => {
                        if receipt.from_device != self.me {
                            return Err(RecvError::Misaddressed(receipt.from_device));
                        }
                        inbound.expired.push((receipt.to_device, receipt.id));
                        Waits::Receipt(receipt.to_device, receipt.id)
                    }
                };
                self.taken.insert(cursor, waits_on);
            }
        }
        self.ack_mailbox().await?;
        Ok(inbound)
    }
}

impl<S, P, A, C, K, O> Messenger<S, P, A, C, K, O>
where
    S: Mailbox,
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    /// The caller has durably kept these expiry receipts (`Inbound::expired`): the mailbox
    /// may now be acked past them.
    pub async fn keep_expired(&mut self, kept: &[(DeviceId, MessageId)]) -> Result<(), RecvError> {
        for waits in self.taken.values_mut() {
            if let Waits::Receipt(device, id) = *waits {
                if kept.contains(&(device, id)) {
                    *waits = Waits::Nothing;
                }
            }
        }
        self.ack_mailbox().await
    }

    /// Ack the mailbox up to the highest cursor below which nothing is still
    /// waiting for the caller. Take never deletes, so until then a crash means
    /// the same items are taken again and absorbed as duplicates.
    pub(super) async fn ack_mailbox(&mut self) -> Result<(), RecvError> {
        let mut up_to = None;
        for (cursor, waits) in &self.taken {
            match *waits {
                Waits::Commit(from, seq) if self.inbox.committed(from) < seq => break,
                Waits::Receipt(..) => break,
                Waits::Commit(..) | Waits::Nothing => up_to = Some(*cursor),
            }
        }
        let Some(up_to) = up_to else { return Ok(()) };
        match self.server.ack(up_to).await {
            Ok(()) => {}
            // Acked on the next fetch or commit; until then a retake is absorbed.
            Err(e) if e.is_down() => return Ok(()),
            Err(_) => return Err(RecvError::Server { down: false }),
        }
        self.taken = self.taken.split_off(&Cursor(up_to.0 + 1));
        self.mailbox_acked = up_to;
        let me = self.me;
        self.update_account(|account| {
            account.cursors.insert(me, up_to);
        })
        .await
        .map_err(RecvError::State)
    }
}
