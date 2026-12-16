//! A file on its way in: its bytes gathered into the groups it is stored in, and what the store is
//! told of it.

use citadel_internal_service_types::{KeptFile, KeptFileName, ObjectId, TransferType};
use citadel_io::tokio::sync::mpsc::{Sender, UnboundedReceiver};
use citadel_sdk::prelude::{ObjectTransferStatus, VirtualObjectMetadata};
use citadel_user::backend::held_objects::HeldObject;
use std::path::PathBuf;
use tokio::task::JoinHandle;

/// The groups queued for the store besides the one it is writing: one, so the store does not wait
/// on the sender while the sender keeps up, and no more, as the SDK queues a transfer's groups.
pub(crate) const STORE_QUEUE_GROUPS: usize = 1;

pub(crate) struct Taking {
    pub file: KeptFile,
    pub sha256: Vec<u8>,
    /// How many bytes have come.
    pub come: u64,
    pub group_len: usize,
    pub group: Vec<u8>,
    pub groups: Sender<Vec<u8>>,
    pub at: UnboundedReceiver<ObjectTransferStatus>,
    pub stored: JoinHandle<Result<(), String>>,
}

impl Taking {
    /// Takes `data` in, waiting while the store is a group behind.
    pub async fn push(&mut self, data: &[u8]) -> Result<(), String> {
        self.come += data.len() as u64;
        if self.come > self.file.size {
            return Err("the file is longer than it was said to be".into());
        }
        self.group.extend_from_slice(data);
        while self.group.len() >= self.group_len {
            let rest = self.group.split_off(self.group_len);
            self.send(rest).await?;
        }
        Ok(())
    }

    /// Sends the group gathered, leaving `rest` as the start of the next.
    async fn send(&mut self, rest: Vec<u8>) -> Result<(), String> {
        let group = std::mem::replace(&mut self.group, rest);
        self.groups
            .send(group)
            .await
            .map_err(|_| "the file could not be stored".to_string())
    }

    /// Waits until the whole file is stored; where it is.
    pub async fn finish(mut self) -> Result<PathBuf, String> {
        if !self.group.is_empty() || self.file.size == 0 {
            self.send(Vec::new()).await?;
        }
        drop(self.groups);
        let stored = self.stored.await;
        stored.map_err(|e| format!("storing the file did not finish: {e}"))??;
        match self.at.recv().await {
            Some(ObjectTransferStatus::ReceptionBeginning(path, _)) => Ok(path),
            _ => Err("the file was stored, but not said where".into()),
        }
    }
}

fn groups_of(size: u64, group_len: usize) -> Result<usize, String> {
    usize::try_from(size.div_ceil(group_len as u64).max(1)).map_err(|e| e.to_string())
}

/// A received file as its sender's transfer announced it, as far as storing it needs.
pub(super) fn received_from(
    sender: u64,
    file: &KeptFile,
    group_len: usize,
) -> Result<VirtualObjectMetadata, String> {
    Ok(VirtualObjectMetadata {
        name: file.file_name.clone(),
        date_created: String::new(),
        author: sender.to_string(),
        // `ObjectLength` is 64 bits wherever an agent runs.
        plaintext_length: file.size as _,
        group_count: groups_of(file.size, group_len)?,
        // Storing a file does not ask which transfer it came by; the ledger keeps that.
        object_id: ObjectId(0),
        cid: sender,
        transfer_type: TransferType::FileTransfer,
    })
}

/// A held object's own metadata, and the length of its groups, if its record is of the file it
/// is named as.
pub(super) fn held_for(file: &KeptFile) -> Result<(VirtualObjectMetadata, usize), String> {
    const NOT_ITS_RECORD: &str = "this is not the record of the object it came with";
    let record = file.record.clone().ok_or(NOT_ITS_RECORD)?;
    let (metadata, group_len) = HeldObject::read_record(record).map_err(|e| e.into_string())?;
    let group_len = group_len.ok_or(NOT_ITS_RECORD)?;
    let (
        KeptFileName::Held { owner_cid, path },
        TransferType::RemoteEncryptedVirtualFilesystem { virtual_path, .. },
    ) = (&file.name, &metadata.transfer_type)
    else {
        return Err(NOT_ITS_RECORD.into());
    };
    let named = virtual_path.to_string_lossy().replace('\\', "/");
    let whole = metadata.group_count == groups_of(file.size, group_len)?;
    match metadata.cid == *owner_cid && named == *path && whole {
        true => Ok((metadata, group_len)),
        false => Err(NOT_ITS_RECORD.into()),
    }
}
