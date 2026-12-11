//! The messenger's account state in the agent: one versioned row in the account's own LocalDB
//! (`ConversationKv`), beside its outbox rows, with compare-and-swap done under one lock. The
//! writer lease (kernel/handover) keeps a second agent of this device from writing it at once.

use crate::kernel::conversations::kv::ConversationKv;
use citadel_multipath::state::{Account, AccountState, StateError, Version, Versioned};
use std::sync::Arc;

const KEY: &str = "multipath-account";

pub(crate) struct KvAccountState {
    kv: Arc<dyn ConversationKv>,
    writing: tokio::sync::Mutex<()>,
}

impl KvAccountState {
    pub(crate) fn new(kv: Arc<dyn ConversationKv>) -> Self {
        Self {
            kv,
            writing: tokio::sync::Mutex::new(()),
        }
    }

    /// The stored row, or version 0 of an empty account before the first commit. A row that
    /// does not decode is an error, never a fresh account.
    async fn read(&self) -> Result<Versioned<Account>, StateError> {
        match self.kv.get(KEY).await.map_err(StateError::Io)? {
            None => Ok(Versioned::default()),
            Some(row) => Versioned::from_row(&row)
                .map_err(|err| StateError::Io(format!("the account row: {err:?}"))),
        }
    }
}

impl AccountState for KvAccountState {
    async fn load(&self) -> Result<Versioned<Account>, StateError> {
        self.read().await
    }

    async fn commit(&self, expect: Version, next: Account) -> Result<Version, StateError> {
        let _writing = self.writing.lock().await;
        if self.read().await?.version != expect {
            return Err(StateError::Conflict);
        }
        let version = Version(expect.0 + 1);
        let row = Versioned {
            version,
            value: next,
        }
        .to_row();
        self.kv.set(KEY, row).await.map_err(StateError::Io)?;
        Ok(version)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kernel::conversations::kv::MemoryKv;
    use citadel_multipath::Seq;

    fn sent(n: u64) -> Account {
        let mut account = Account::default();
        let device = citadel_multipath::DeviceId {
            cid: citadel_multipath::Cid(1),
            device: [0; 16],
        };
        account.send_seq.insert((device, device), Seq(n));
        account
    }

    #[tokio::test]
    async fn a_commit_needs_the_version_it_read_and_survives_a_new_handle() {
        let kv = Arc::new(MemoryKv::default());
        let state = KvAccountState::new(kv.clone());
        assert_eq!(state.load().await.unwrap(), Versioned::default());
        assert_eq!(state.commit(Version(0), sent(1)).await, Ok(Version(1)));
        assert_eq!(
            state.commit(Version(0), sent(2)).await,
            Err(StateError::Conflict),
            "a stale writer loses"
        );
        let again = KvAccountState::new(kv.clone()).load().await.unwrap();
        assert_eq!((again.version, again.value), (Version(1), sent(1)));

        kv.set(KEY, vec![1, 0xff]).await.unwrap();
        assert!(matches!(state.load().await, Err(StateError::Io(_))));
    }
}
