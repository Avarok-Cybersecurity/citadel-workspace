//! A browser store's first write cut short by a reload: the in-page agent must still start.
//!
//! `OpfsStore` keeps OPFS's order of events: `createWritable()` on `getFileHandle({create:
//! true})` lists the file at once, empty, and only `close()` swaps the new contents in. A write
//! dropped between the two (the worker terminated by a reload or a closed tab) leaves a listed,
//! zero-length file. The page reported exactly this on the next start: `in-page agent failed to
//! start: EOF while parsing a value at line 1 column 0`, from the handover manifest the agent
//! writes first (`claim`, worker_role.rs).

use super::*;
use crate::kernel::browser_records::{BrowserRecords, BrowserShelf};
use crate::kernel::handover::manifest_store::MemoryManifest;
use crate::kernel::kept_sessions::SessionShelf;
use async_trait::async_trait;
use citadel_internal_service_types::LeaseHolder::InPageAgent;
use citadel_user::backend::file_io::{AsyncStreamWriter, DirEntry, FileIO};
use citadel_user::misc::AccountError;
use futures::FutureExt;
use parking_lot::Mutex;
use std::collections::BTreeMap;
use zeroize::Zeroizing;

const TTL: u64 = 15_000;
const OBSERVED: &str = "EOF while parsing a value at line 1 column 0";

#[derive(Default)]
struct OpfsStore {
    files: Mutex<BTreeMap<String, Vec<u8>>>,
    /// Writes open their file and then never reach `close()`.
    cut_short: Mutex<bool>,
}

#[async_trait]
impl FileIO for OpfsStore {
    async fn create_dir_all(&self, _path: &str) -> Result<(), AccountError> {
        Ok(())
    }
    async fn write_file(&self, path: &str, data: &[u8]) -> Result<(), AccountError> {
        let _listed = self.files.lock().entry(path.to_string()).or_default();
        if *self.cut_short.lock() {
            std::future::pending::<()>().await;
        }
        let _old = self.files.lock().insert(path.to_string(), data.to_vec());
        Ok(())
    }
    async fn read_file(&self, path: &str) -> Result<Vec<u8>, AccountError> {
        self.files
            .lock()
            .get(path)
            .cloned()
            .ok_or_else(|| AccountError::msg("absent"))
    }
    async fn remove_file(&self, path: &str) -> Result<(), AccountError> {
        let _gone = self.files.lock().remove(path);
        Ok(())
    }
    async fn remove_dir_all(&self, _path: &str) -> Result<(), AccountError> {
        unreachable!("records never remove a directory")
    }
    async fn read_dir(&self, path: &str) -> Result<Vec<DirEntry>, AccountError> {
        let prefix = format!("{path}/");
        Ok(self
            .files
            .lock()
            .keys()
            .filter(|key| {
                key.strip_prefix(&prefix)
                    .is_some_and(|rest| !rest.contains('/'))
            })
            .map(|key| DirEntry {
                path: key.clone(),
                is_file: true,
                extension: None,
            })
            .collect())
    }
    async fn create_streaming_writer(
        &self,
        _path: &str,
    ) -> Result<Box<dyn AsyncStreamWriter>, AccountError> {
        unreachable!("records are written whole")
    }
}

fn records(store: &Arc<OpfsStore>) -> BrowserRecords {
    BrowserRecords::in_store(store.clone(), "agent".to_string())
}

fn claimant(manifest: Arc<dyn ManifestStore>) -> HandoverSide {
    HandoverSide {
        me: InPageAgent,
        ports: Vec::new(),
        manifest,
    }
}

/// The first start's write, ended by the worker's termination before it committed.
fn cut_short(store: &Arc<OpfsStore>, write: impl std::future::Future) {
    *store.cut_short.lock() = true;
    assert!(
        write.now_or_never().is_none(),
        "the write was meant to stall before close()"
    );
    *store.cut_short.lock() = false;
}

#[tokio::test]
async fn an_empty_manifest_read_as_a_record_is_the_failure_the_page_reported() {
    let manifest = Arc::new(MemoryManifest::default());
    manifest.save(Vec::new()).await.unwrap();
    let (_, why) = claimant(manifest).claim(0, TTL).await.unwrap_err();
    assert_eq!(why, OBSERVED);
}

#[tokio::test]
async fn a_manifest_whose_first_write_was_cut_short_lets_the_next_start_claim() {
    let store = Arc::new(OpfsStore::default());
    let manifest: Arc<dyn ManifestStore> = Arc::new(records(&store).record("handover.json"));
    cut_short(&store, claimant(manifest.clone()).claim(0, TTL));
    assert_eq!(
        store.files.lock().get("agent/handover.json"),
        Some(&Vec::new())
    );

    let lease = claimant(manifest.clone())
        .claim(1, TTL)
        .await
        .expect("the next start claims");
    assert_eq!(lease.holder, InPageAgent);
    assert!(!manifest
        .load()
        .await
        .unwrap()
        .expect("the claim committed")
        .is_empty());
}

#[tokio::test]
async fn a_committed_record_reads_back_whole() {
    let store = Arc::new(OpfsStore::default());
    let manifest = records(&store).record("handover.json");
    manifest
        .save(b"{\"lease\":null,\"stamps\":[]}".to_vec())
        .await
        .unwrap();
    assert_eq!(
        manifest.load().await.unwrap().as_deref(),
        Some(&b"{\"lease\":null,\"stamps\":[]}"[..])
    );
    assert_eq!(
        records(&store).record("absent.json").load().await.unwrap(),
        None
    );
}

#[tokio::test]
async fn a_kept_session_whose_first_write_was_cut_short_is_no_session() {
    let store = Arc::new(OpfsStore::default());
    let shelf = BrowserShelf::within(records(&store));
    shelf
        .put(1, Zeroizing::new(b"kept".to_vec()))
        .await
        .unwrap();
    cut_short(&store, shelf.put(2, Zeroizing::new(b"cut".to_vec())));
    let kept: Vec<(u64, Vec<u8>)> = shelf
        .load_all()
        .await
        .unwrap()
        .into_iter()
        .map(|(cid, r)| (cid, r.to_vec()))
        .collect();
    assert_eq!(kept, vec![(1, b"kept".to_vec())]);
}
