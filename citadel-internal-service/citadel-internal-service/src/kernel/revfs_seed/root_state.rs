//! Whether this agent can make an account a new recovery phrase: only one that holds the account's
//! root can. A browser that was lent the account's file keys holds the root sealed, and cannot.

use super::{account, vault_of, Vault};
use crate::kernel::handover::THIS_AGENT;
use citadel_internal_service_types::{LeaseHolder, RecoveryRootState};
use citadel_sdk::prelude::{NodeRemote, Ratchet};

/// Whether this agent holds `cid`'s root, and so can make it a new recovery phrase.
pub(crate) async fn root_state<R: Ratchet>(
    vault: Option<&Vault>,
    remote: &NodeRemote<R>,
    cid: u64,
) -> Result<RecoveryRootState, String> {
    let vault = vault_of(vault)?;
    let keys = vault.keys().await?;
    let _records = vault.accounts.records.lock().await;
    Ok(match account::opens(remote, &keys, cid).await? {
        true => RecoveryRootState::Held,
        false => RecoveryRootState::ElsewhereOnThisDevice,
    })
}

/// Why an agent without `cid`'s root makes no new phrase and approves no device: neither would
/// have the keys to what the account stored before.
const ROOT_ELSEWHERE: &str = match THIS_AGENT {
    LeaseHolder::InPageAgent => {
        "This browser doesn't keep your recovery phrase's secret. Do this in Citadel Agent on this \
         computer instead"
    }
    LeaseHolder::InstalledAgent => {
        "This agent doesn't have your recovery phrase's secret. Sign in here with your current \
         recovery phrase first, then try again"
    }
};

/// `Ok` when this agent holds `cid`'s root.
pub(crate) async fn needs_root<R: Ratchet>(
    vault: Option<&Vault>,
    remote: &NodeRemote<R>,
    cid: u64,
) -> Result<(), String> {
    match root_state(vault, remote, cid).await? {
        RecoveryRootState::Held => Ok(()),
        RecoveryRootState::ElsewhereOnThisDevice => Err(ROOT_ELSEWHERE.to_string()),
    }
}
