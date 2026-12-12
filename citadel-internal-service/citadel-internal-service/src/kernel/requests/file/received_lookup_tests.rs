//! Which file a key names: only one the agent recorded for this session, by its own record.

use super::{find, RecordedFiles};
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::pulled_reads::{PulledKey, Recorded};
use crate::kernel::received_files;
use crate::kernel::received_reads::ReceivedTables;
use crate::kernel::requests::file::file_identity::identify;
use crate::kernel::requests::file::received_action::Refused;
use citadel_internal_service_types::{LeaseHolder, ObjectId, ReceivedFileRefusal};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// One session's tables: a pulled table and a received one.
#[derive(Default)]
struct Tables {
    pulled: HashMap<PulledKey, Recorded>,
    received: Mutex<HashMap<PulledKey, Recorded>>,
}

impl ReceivedTables for Tables {
    fn holds(&self, _cid: u64, key: &PulledKey) -> bool {
        self.received.lock().contains_key(key)
    }
    fn load(&self, _cid: u64, key: &PulledKey, file: Recorded) -> Result<(), String> {
        self.received.lock().insert(key.clone(), file);
        Ok(())
    }
}

impl RecordedFiles for Tables {
    fn pulled(&self, _cid: u64, key: &PulledKey) -> Option<Recorded> {
        self.pulled.get(key).cloned()
    }
    fn received(&self, _cid: u64, key: &PulledKey) -> Option<Recorded> {
        self.received.lock().get(key).cloned()
    }
}

fn key(peer: u64, path: &str) -> PulledKey {
    PulledKey {
        peer_cid: Some(peer),
        virtual_directory: PathBuf::from(path),
        transfer: None,
    }
}

const ME: LeaseHolder = LeaseHolder::InstalledAgent;

fn brought_by(transfer: Option<ObjectId>, key: PulledKey) -> PulledKey {
    PulledKey { transfer, ..key }
}

/// The transfer that brought `a_file`.
const BROUGHT: Option<ObjectId> = Some(ObjectId(1));

fn a_file() -> (tempfile::TempDir, Recorded) {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("report.pdf");
    std::fs::write(&file, b"pdf").unwrap();
    let recorded = Recorded {
        identity: identify(&file).unwrap(),
        saved: file,
        transfer: BROUGHT,
    };
    (dir, recorded)
}

#[tokio::test]
async fn a_key_the_agent_never_recorded_is_not_received() {
    let tables = Tables::default();
    let store = MemoryKv::default();
    for k in [
        key(9, "/agent/transfers/9/report.pdf"),
        PulledKey {
            peer_cid: None,
            virtual_directory: PathBuf::from("/etc/passwd"),
            transfer: None,
        },
    ] {
        assert_eq!(
            find(&tables, &store, ME, 7, &k).await,
            Err(Refused::of(ReceivedFileRefusal::NotReceived))
        );
    }
}

#[tokio::test]
async fn a_received_file_is_found_from_the_ledger_after_a_restart() {
    let (_dir, file) = a_file();
    let store = MemoryKv::default();
    received_files::record(&store, ME, 9, file.clone(), 1, &|_: &Path| true)
        .await
        .unwrap();
    let tables = Tables::default();
    let k = key(9, file.saved.to_str().unwrap());
    let found = find(&tables, &store, ME, 7, &brought_by(BROUGHT, k)).await;
    assert_eq!(found, Ok(file));
}

/// The person deleted the first file, and the sender's next of that name took its place.
#[tokio::test]
async fn the_file_of_another_transfer_is_not_opened_for_an_older_entry() {
    let (_dir, file) = a_file();
    let store = MemoryKv::default();
    let k = key(9, file.saved.to_str().unwrap());
    received_files::record(&store, ME, 9, file, 1, &|_: &Path| true)
        .await
        .unwrap();
    let older = Some(ObjectId(2));
    let found = find(&Tables::default(), &store, ME, 7, &brought_by(older, k)).await;
    assert_eq!(found, Err(Refused::of(ReceivedFileRefusal::Replaced)));
}

#[tokio::test]
async fn a_file_from_another_sender_is_not_received() {
    let (_dir, file) = a_file();
    let store = MemoryKv::default();
    received_files::record(&store, ME, 9, file.clone(), 1, &|_: &Path| true)
        .await
        .unwrap();
    let k = key(8, file.saved.to_str().unwrap());
    assert_eq!(
        find(&Tables::default(), &store, ME, 7, &k).await,
        Err(Refused::of(ReceivedFileRefusal::NotReceived))
    );
}

#[tokio::test]
async fn a_pull_is_found_by_its_record_not_by_the_key() {
    let (_dir, file) = a_file();
    let k = key(9, "/shared/report.pdf");
    let recorded = file;
    let mut tables = Tables::default();
    tables.pulled.insert(k.clone(), recorded.clone());
    let found = find(&tables, &MemoryKv::default(), ME, 7, &k).await;
    assert_eq!(found, Ok(recorded), "the saved path, not the virtual one");
}

/// The file stays with the agent that received it until it is moved, and the person is told
/// what to do to open it.
#[tokio::test]
async fn a_file_the_other_agent_has_is_not_opened_and_says_where_it_is() {
    let (_dir, file) = a_file();
    let store = MemoryKv::default();
    let k = key(9, file.saved.to_str().unwrap());
    received_files::record(&store, ME, 9, file, 1, &|_: &Path| true)
        .await
        .unwrap();
    let browser = LeaseHolder::InPageAgent;
    let refused = find(&Tables::default(), &store, browser, 7, &k).await;
    let refused = refused.unwrap_err();
    assert_eq!(refused.refusal, ReceivedFileRefusal::HeldElsewhere);
    assert!(refused.message.contains("Start the agent"), "{refused:?}");
}
