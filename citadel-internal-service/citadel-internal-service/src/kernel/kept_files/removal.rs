//! What an account received goes when the account does. Received files are stored under the peer
//! that sent them, which two accounts of one device may share, so only the account's own ledger
//! says which are its.

use crate::kernel::conversations::kv::ConversationKv;
use crate::kernel::files::AgentFiles;
use crate::kernel::pulled_reads::Recorded;
use crate::kernel::received_files::entries;
use citadel_internal_service_types::LeaseHolder;
use citadel_sdk::logging::warn;

/// The files the agent `me` has of the account whose ledger this is. Asked before the account is
/// deleted, as its ledger goes with it.
pub(crate) async fn received_by(
    ledger: &dyn ConversationKv,
    me: LeaseHolder,
) -> Result<Vec<Recorded>, String> {
    let mut entries = entries(ledger).await?;
    entries.retain(|entry| entry.holder == me);
    Ok(entries.into_iter().map(|entry| entry.file).collect())
}

/// Removes `received`, once the account is gone. One that is no longer the file received is the
/// person's own by now, and stays.
pub(crate) async fn remove(files: &dyn AgentFiles, received: Vec<Recorded>) {
    for file in received {
        if files.identify(&file.saved).await.as_ref() != Some(&file.identity) {
            continue;
        }
        if let Err(e) = files.remove_file(&file.saved).await {
            warn!(target: "citadel", "a deleted account's file {:?} was not removed: {e}", file.saved);
        }
    }
}
