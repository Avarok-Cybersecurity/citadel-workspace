//! Account commits, and acks back to a sender.

use super::send::Outcome;
use super::{Clock, Entropy, Messenger};
use crate::ids::{DeviceId, Seq};
use crate::outbox::OutboxStore;
use crate::path::{PeerPath, ServerPath};
use crate::state::{Account, AccountState, DeviceCrypto, StateError};
use crate::wire::{AckBody, Header, Kind};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AckError {
    Crypto(crate::state::CryptoError),
}

impl<S, P, A, C, K, O> Messenger<S, P, A, C, K, O>
where
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    /// Apply `change` to the shared account with compare-and-swap, against the
    /// cached version first, reloading only when another device got there
    /// before us.
    pub(super) async fn update_account<T>(
        &mut self,
        mut change: impl FnMut(&mut Account) -> T,
    ) -> Result<T, StateError> {
        for _ in 0..self.limits.commit_attempts {
            let mut next = self.cached.value.clone();
            let out = change(&mut next);
            match self.account.commit(self.cached.version, next.clone()).await {
                Ok(version) => {
                    self.cached = crate::state::Versioned {
                        version,
                        value: next,
                    };
                    return Ok(out);
                }
                Err(StateError::Conflict) => self.cached = self.account.load().await?,
                Err(other) => return Err(other),
            }
        }
        Err(StateError::Conflict)
    }

    /// `to` is owed an ack for everything up to `up_to`; `flush_acks` sends it.
    pub(super) fn owe_ack(&mut self, to: DeviceId, up_to: Seq) {
        let owed = self.owed.entry(to).or_default();
        *owed = (*owed).max(up_to);
    }
}

impl<S, P, A, C, K, O> Messenger<S, P, A, C, K, O>
where
    S: ServerPath,
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    /// Send every owed ack. One that finds no path (`Held`, including a sender whose key this
    /// device has not learned yet) stays owed for the next flush; one a path refused is not
    /// retried here: the sender retries the envelopes it covers, and each duplicate is owed
    /// again.
    pub async fn flush_acks(&mut self) -> Result<(), AckError> {
        let owed: alloc::vec::Vec<(DeviceId, Seq)> =
            self.owed.iter().map(|(to, seq)| (*to, *seq)).collect();
        for (to, up_to) in owed {
            if self.send_ack(to, up_to).await? != Outcome::Held {
                self.owed.remove(&to);
                self.flushed.insert(to, up_to);
            }
        }
        Ok(())
    }

    /// Tell `to` that everything it sent us up to `up_to` is kept.
    async fn send_ack(&mut self, to: DeviceId, up_to: Seq) -> Result<Outcome, AckError> {
        if self.entry_for(to).is_none() {
            self.refresh_directory(to.cid).await;
        }
        let Some(entry) = self.entry_for(to) else {
            return Ok(Outcome::Held);
        };
        let key = entry.key.clone();
        let header = Header {
            id: self.env.message_id(),
            from_device: self.me,
            to_device: to,
            seq: Seq::NONE,
            kind: Kind::Ack,
            ttl: None,
        };
        let env = self
            .crypto
            .seal_for(&key, header, &AckBody { up_to }.encode())
            .map_err(AckError::Crypto)?;
        Ok(self.put_on_path(to, env, None).await)
    }
}
