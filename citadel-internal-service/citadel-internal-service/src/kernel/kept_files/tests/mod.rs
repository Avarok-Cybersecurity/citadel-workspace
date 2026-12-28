//! A browser's files moving to the installed agent, over two real stores: each agent keeps its own
//! copy of the account's ledger, which the handover's mirror carries between them.

mod moves;

use super::accounts::Accounts;
use super::take::Slot;
use super::{removal, Keep};
use crate::kernel::conversations::kv::{ConversationKv, MemoryKv};
use crate::kernel::files::host::HostFiles;
use crate::kernel::files::store::StoreFiles;
use crate::kernel::files::AgentFiles;
use crate::kernel::pulled_reads::Recorded;
use crate::kernel::received_files::{self, entries, Found};
use crate::kernel::requests::file::transfer_root::BrowserTransferRoot;
use async_trait::async_trait;
use citadel_internal_service_types::{
    KeptFile, KeptFileName, KeptFileSettled, KeptFileTaken, KeptFilesAnswer, KeptFilesStep,
    LeaseHolder, ObjectId, TransferType,
};
use citadel_io::tokio::sync::mpsc::{channel, unbounded_channel, UnboundedSender};
use citadel_sdk::prelude::{
    AccountManager, BackendType, ObjectTransferStatus, PersistenceHandler, StackedRatchet,
    VirtualObjectMetadata,
};
use citadel_user::backend::ObjectGroups;
use std::path::{Path, PathBuf};
use std::sync::Arc;

const BROWSER: LeaseHolder = LeaseHolder::InPageAgent;
const INSTALLED: LeaseHolder = LeaseHolder::InstalledAgent;
const ACCOUNT: u64 = 7;
const PEER: u64 = 9;
/// Over one group, and no whole number of chunks.
const CHUNK: usize = 300_000;

type Backend = PersistenceHandler<StackedRatchet, StackedRatchet>;

/// The account's ledger in memory; objects stored through the SDK's own backend.
struct OneAccount(Arc<MemoryKv>, Backend);

#[async_trait]
impl Accounts for OneAccount {
    async fn own(&self) -> Result<Vec<u64>, String> {
        Ok(vec![ACCOUNT])
    }
    fn ledger(&self, _cid: u64) -> Box<dyn ConversationKv> {
        Box::new(Arc::clone(&self.0))
    }
    async fn store(
        &self,
        groups: ObjectGroups,
        metadata: &VirtualObjectMetadata,
        at: UnboundedSender<ObjectTransferStatus>,
    ) -> Result<(), String> {
        Accounts::store(&self.1, groups, metadata, at).await
    }
}

struct Side {
    me: LeaseHolder,
    _dir: tempfile::TempDir,
    ledger: Arc<MemoryKv>,
    keep: Keep,
    slot: Slot,
}

impl Side {
    async fn of(me: LeaseHolder) -> Self {
        let dir = tempfile::tempdir().unwrap();
        // Resolved, as a path inside is compared with what the disk calls it.
        let home = dir.path().canonicalize().unwrap();
        let backend = BackendType::Filesystem(home.to_string_lossy().into_owned());
        let manager: AccountManager<StackedRatchet, StackedRatchet> =
            AccountManager::new(backend.clone(), None, None, None)
                .await
                .unwrap();
        let store = backend.file_store().unwrap();
        let staging = BrowserTransferRoot::at(PathBuf::from("staged"));
        let files: Arc<dyn AgentFiles> = match me {
            LeaseHolder::InPageAgent => Arc::new(StoreFiles::new(store.clone(), staging)),
            LeaseHolder::InstalledAgent => Arc::new(HostFiles::new(staging, &backend)),
        };
        let ledger = Arc::new(MemoryKv::default());
        let backend = manager.get_persistence_handler().clone();
        Self {
            me,
            _dir: dir,
            keep: Keep {
                accounts: Arc::new(OneAccount(ledger.clone(), backend)),
                files,
                store,
            },
            ledger,
            slot: Slot::default(),
        }
    }

    /// A file from the peer, stored and recorded as this agent's own reception is.
    async fn receives(&self, name: &str, transfer: u128, bytes: &[u8]) -> PathBuf {
        let saved = self.stores(name, TransferType::FileTransfer, bytes).await;
        let file = Recorded {
            identity: self.keep.files.identify(&saved).await.unwrap(),
            saved: saved.clone(),
            transfer: Some(ObjectId(transfer)),
        };
        let (ledger, here) = (self.ledger.as_ref(), &|_: &Path| true);
        received_files::record(ledger, self.me, PEER, file, 1, here)
            .await
            .unwrap();
        saved
    }

    async fn holds_object(&self, path: &str, bytes: &[u8]) {
        let transfer_type = TransferType::RemoteEncryptedVirtualFilesystem {
            virtual_path: path.into(),
            security_level: Default::default(),
        };
        self.stores("object", transfer_type, bytes).await;
    }

    async fn stores(&self, name: &str, transfer_type: TransferType, bytes: &[u8]) -> PathBuf {
        // Room for every group: this sends the whole file before the store starts to drain it.
        let (groups, coming) = channel(bytes.len().div_ceil(CHUNK).max(1));
        for group in bytes.chunks(CHUNK) {
            groups.send(group.to_vec()).await.unwrap();
        }
        if bytes.is_empty() {
            groups.send(Vec::new()).await.unwrap(); // Nothing at all still comes as one group.
        }
        drop(groups);
        let metadata = VirtualObjectMetadata {
            name: name.into(),
            date_created: String::new(),
            author: String::new(),
            plaintext_length: bytes.len(),
            group_count: bytes.len().div_ceil(CHUNK).max(1),
            object_id: ObjectId(0),
            cid: PEER,
            transfer_type,
        };
        let (at, mut where_to) = unbounded_channel();
        let accounts = &self.keep.accounts;
        accounts.store(coming, &metadata, at).await.unwrap();
        match where_to.recv().await {
            Some(ObjectTransferStatus::ReceptionBeginning(path, _)) => path,
            other => panic!("not stored: {other:?}"),
        }
    }

    /// The ledger of `other`, as a mirror leaves it here.
    fn mirrors(&self, other: &Side) {
        *self.ledger.0.lock() = other.ledger.0.lock().clone();
    }

    /// What the chat entry of `transfer`, which names its file by `at`, opens here.
    async fn opens(&self, at: &Path, transfer: u128) -> Result<Vec<u8>, LeaseHolder> {
        let (ledger, by) = (self.ledger.as_ref(), Some(ObjectId(transfer)));
        match received_files::lookup(ledger, self.me, PEER, at, by)
            .await
            .unwrap()
        {
            Found::Here(file) => Ok(std::fs::read(file.saved).unwrap()),
            Found::With(holder) => Err(holder),
            Found::Never => panic!("{at:?} was never received"),
        }
    }

    async fn lists(&self) -> Vec<KeptFile> {
        match self.keep.give(KeptFilesStep::List, false).await.unwrap() {
            KeptFilesAnswer::Files(files) => files,
            other => panic!("not a list: {other:?}"),
        }
    }

    async fn gives(&self, name: &KeptFileName, offset: u64) -> (Vec<u8>, Option<Vec<u8>>) {
        let read = KeptFilesStep::Read {
            name: name.clone(),
            offset,
            max_len: CHUNK as u32,
        };
        match self.keep.give(read, false).await.unwrap() {
            KeptFilesAnswer::Chunk { data, sha256, .. } => (data, sha256),
            other => panic!("not a chunk: {other:?}"),
        }
    }

    async fn removes(&self, name: &KeptFileName, because: KeptFileSettled) -> Result<(), String> {
        let remove = KeptFilesStep::Remove {
            name: name.clone(),
            because,
        };
        self.keep.give(remove, false).await.map(drop)
    }
}

/// Carries `file` across as the page does; what the installed agent made of it.
async fn carry(from: &Side, to: &Side, file: &KeptFile) -> Result<KeptFileTaken, String> {
    let mut offset = 0;
    loop {
        let (data, sha256) = from.gives(&file.name, offset).await;
        let taken = to
            .keep
            .take(&to.slot, file.clone(), offset, &data, sha256.as_deref())
            .await?;
        if taken != KeptFileTaken::More {
            return Ok(taken);
        }
        offset += data.len() as u64;
    }
}

/// Moves everything, as the page does: copies, then the mirror, then the removals.
async fn move_all(from: &Side, to: &Side) {
    let mut settled = Vec::new();
    for file in from.lists().await {
        match carry(from, to, &file).await.unwrap() {
            KeptFileTaken::Settled(because) => settled.push((file.name, because)),
            other => panic!("{file:?} was not moved: {other:?}"),
        }
    }
    from.mirrors(to);
    for (name, because) in settled {
        from.removes(&name, because).await.unwrap();
    }
}

async fn both() -> (Side, Side) {
    (Side::of(BROWSER).await, Side::of(INSTALLED).await)
}
