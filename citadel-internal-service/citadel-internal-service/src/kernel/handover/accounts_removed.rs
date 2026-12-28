//! An account the person removed from this device, with everything kept beside its record.

use super::accounts_port::AccountsPort;
use crate::kernel::conversations::store_lifecycle::forget_account;
use crate::kernel::kept_files::accounts::Accounts;
use crate::kernel::kept_files::removal::{self, received_by};
use crate::kernel::kept_messages::give::AGENT;
use citadel_sdk::prelude::Ratchet;

impl<R: Ratchet> AccountsPort<R> {
    pub(super) async fn remove(&self, cid: u64) -> Result<(), String> {
        let received = received_by(self.backend.ledger(cid).as_ref(), self.me).await?;
        let removed = self.backend.delete_cnac_by_cid(cid).await;
        removed.map_err(|e| e.into_string())?;
        let kept = self.backend.ledger(AGENT);
        match &self.conversations {
            Some(conversations) => conversations.forget(kept.as_ref(), cid).await?,
            None => forget_account(kept.as_ref(), cid).await?,
        }
        self.roots.forget(cid).await?;
        if let Some(set_by) = &self.set_by {
            set_by.forget(cid).await?;
        }
        if let Some(known) = &self.known {
            known.forget(cid).await?;
        }
        if let Some(files) = &self.files {
            removal::remove(files.as_ref(), received).await;
        }
        Ok(())
    }
}
