//! The files and conversations a browser kept, as a running agent takes them (kernel/kept_files,
//! kernel/kept_messages).

#[cfg(not(target_arch = "wasm32"))]
use crate::kernel::kept_files::accounts::Accounts;
#[cfg(not(target_arch = "wasm32"))]
use crate::kernel::kept_files::Keep;
#[cfg(not(target_arch = "wasm32"))]
use crate::kernel::kept_messages;
#[cfg(not(target_arch = "wasm32"))]
use crate::kernel::requests::handover_removed;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
#[cfg(not(target_arch = "wasm32"))]
use citadel_internal_service_types::{KeptFileName, KeptFileTaken, KeptMessagesTaken};
use citadel_internal_service_types::{
    KeptFilesAnswer, KeptFilesStep, KeptMessagesAnswer, KeptMessagesStep,
};
use citadel_sdk::prelude::Ratchet;
#[cfg(not(target_arch = "wasm32"))]
use std::sync::Arc;
use uuid::Uuid;

/// A running agent takes files and gives none: what it holds, a page reads by its own requests.
#[cfg(not(target_arch = "wasm32"))]
pub(super) async fn take<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    step: KeptFilesStep,
) -> Result<KeptFilesAnswer, String> {
    let KeptFilesStep::Take {
        file,
        offset,
        data,
        sha256,
    } = step
    else {
        return Err("a running agent gives no files".into());
    };
    // Held for a peer of the account that stays in the browser, it may be.
    if matches!(file.name, KeptFileName::Held { .. })
        && !this.account_proofs.others(uuid).is_empty()
    {
        return Ok(KeptFilesAnswer::Taken(KeptFileTaken::Unknown));
    }
    let manager = this.remote().account_manager();
    let store = manager.get_backend_type().file_store();
    let keep = Keep {
        accounts: Arc::new(manager.get_persistence_handler().clone()),
        files: this.files()?,
        store: store.ok_or("this agent keeps no files")?,
    };
    let taken = keep.take(&this.taking, file, offset, &data, sha256.as_deref());
    taken.await.map(KeptFilesAnswer::Taken)
}

#[cfg(target_arch = "wasm32")]
pub(super) async fn take<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _uuid: Uuid,
    _step: KeptFilesStep,
) -> Result<KeptFilesAnswer, String> {
    Err("files are moved to the installed agent, not to this one".into())
}

/// It takes conversations too, and gives none: its own a page reads by its own requests.
#[cfg(not(target_arch = "wasm32"))]
pub(super) async fn gather<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    step: KeptMessagesStep,
) -> Result<KeptMessagesAnswer, String> {
    let KeptMessagesStep::Take {
        conversation,
        from,
        records,
        sha256,
    } = step
    else {
        return Err("a running agent gives no conversations".into());
    };
    let accounts = this.remote().account_manager().get_persistence_handler();
    if !accounts.own().await?.contains(&conversation.cid)
        || handover_removed::is_of_a_removed_one(this, uuid, conversation.cid).await?
    {
        return Ok(KeptMessagesAnswer::Taken(KeptMessagesTaken::Unknown));
    }
    let (slot, engine) = (&this.gathering, &this.conversations);
    let taken = kept_messages::take::take(slot, engine, this, conversation, from, records, sha256);
    taken.await.map(KeptMessagesAnswer::Taken)
}

#[cfg(target_arch = "wasm32")]
pub(super) async fn gather<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _uuid: Uuid,
    _step: KeptMessagesStep,
) -> Result<KeptMessagesAnswer, String> {
    Err("conversations are moved to the installed agent, not to this one".into())
}
