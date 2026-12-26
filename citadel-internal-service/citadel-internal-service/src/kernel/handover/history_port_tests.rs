//! The word is left in each account, and is the one the in-page agent reads.

use super::*;
use crate::kernel::conversations::history_note::NOTE;
use crate::kernel::conversations::kv::{ConversationKv, MemoryKv};
use crate::kernel::handover::takeover::VALUES;
use citadel_io::tokio::sync::mpsc::UnboundedSender;
use citadel_sdk::prelude::{ObjectTransferStatus, VirtualObjectMetadata};
use citadel_user::backend::ObjectGroups;

/// Two accounts, each with its values.
#[derive(Default)]
struct TwoAccounts([Arc<MemoryKv>; 2]);

#[async_trait]
impl Accounts for TwoAccounts {
    async fn own(&self) -> Result<Vec<u64>, String> {
        Ok(vec![0, 1])
    }
    fn ledger(&self, cid: u64) -> Box<dyn ConversationKv> {
        Box::new(self.0[cid as usize].clone())
    }
    async fn store(
        &self,
        _: ObjectGroups,
        _: &VirtualObjectMetadata,
        _: UnboundedSender<ObjectTransferStatus>,
    ) -> Result<(), String> {
        Err("no files here".into())
    }
}

#[tokio::test]
async fn each_account_is_told_that_the_other_agent_may_keep_its_conversations() {
    let accounts = TwoAccounts::default();
    let values = accounts.0.clone();
    let port = HistoryPort(Arc::new(accounts));
    assert!(port.may_be_behind().await.is_ok());
    for account in values {
        let names: Vec<_> = account.0.lock().keys().cloned().collect();
        assert_eq!(names, [NOTE]);
    }
}

/// takeover.rs names the place itself, as it also builds against an SDK that keeps it private.
#[test]
fn the_accounts_values_are_where_the_sdk_keeps_them() {
    assert_eq!(VALUES, citadel_sdk::backend_kv_store::DATA_MAP_KEY);
}
