//! The word left in each account, as the in-page agent takes it over, of the conversations the
//! installed agent keeps (kernel/conversations/history_note.rs).

use super::manifest::RecordDigest;
use super::ports::{store_error, RecordPort, Stored};
use super::Refusal;
use crate::kernel::conversations::history_note::taken_over;
use crate::kernel::kept_files::accounts::Accounts;
use async_trait::async_trait;
use citadel_internal_service_types::AccountRecordKey;
use std::sync::Arc;

/// No record of its own: only the word, beside the accounts'.
pub(crate) struct HistoryPort(pub Arc<dyn Accounts>);

#[async_trait]
impl RecordPort for HistoryPort {
    fn owns(&self, _key: AccountRecordKey) -> bool {
        false
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(Stored::new())
    }

    async fn write(
        &self,
        _key: AccountRecordKey,
        _bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        Err(store_error("no record is written here"))
    }

    async fn may_be_behind(&self) -> Result<(), Refusal> {
        for cid in self.0.own().await.map_err(store_error)? {
            let account = self.0.ledger(cid);
            taken_over(account.as_ref()).await.map_err(store_error)?;
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "history_port_tests.rs"]
mod tests;
