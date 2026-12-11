//! Which file a key names: only one the agent recorded for this session, by its own record.

use super::{find, RecordedFiles};
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::pulled_reads::{PulledKey, Recorded};
use crate::kernel::received_files;
use crate::kernel::received_reads::ReceivedTables;
use crate::kernel::requests::file::file_identity::{identify, FileIdentity};
use crate::kernel::requests::file::received_action::Refused;
use citadel_internal_service_types::ReceivedFileRefusal;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::PathBuf;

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
    fn load(&self, _cid: u64, key: &PulledKey, identity: FileIdentity) -> Result<(), String> {
        let saved = key.virtual_directory.clone();
        let recorded = Recorded { saved, identity };
        self.received.lock().insert(key.clone(), recorded);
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
    }
}

fn a_file() -> (tempfile::TempDir, PathBuf, FileIdentity) {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("report.pdf");
    std::fs::write(&file, b"pdf").unwrap();
    let identity = identify(&file).unwrap();
    (dir, file, identity)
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
        },
    ] {
        assert_eq!(
            find(&tables, &store, 7, &k).await,
            Err(Refused::of(ReceivedFileRefusal::NotReceived))
        );
    }
}

#[tokio::test]
async fn a_received_file_is_found_from_the_ledger_after_a_restart() {
    let (_dir, file, identity) = a_file();
    let store = MemoryKv::default();
    received_files::record(&store, 9, &file, identity.clone(), 1, &|_| true)
        .await
        .unwrap();
    let tables = Tables::default();
    let k = key(9, file.to_str().unwrap());
    let found = find(&tables, &store, 7, &k).await.unwrap();
    assert_eq!(
        found,
        Recorded {
            saved: file,
            identity
        }
    );
}

#[tokio::test]
async fn a_file_from_another_sender_is_not_received() {
    let (_dir, file, identity) = a_file();
    let store = MemoryKv::default();
    received_files::record(&store, 9, &file, identity, 1, &|_| true)
        .await
        .unwrap();
    let k = key(8, file.to_str().unwrap());
    assert_eq!(
        find(&Tables::default(), &store, 7, &k).await,
        Err(Refused::of(ReceivedFileRefusal::NotReceived))
    );
}

#[tokio::test]
async fn a_pull_is_found_by_its_record_not_by_the_key() {
    let (_dir, file, identity) = a_file();
    let k = key(9, "/shared/report.pdf");
    let recorded = Recorded {
        saved: file,
        identity,
    };
    let mut tables = Tables::default();
    tables.pulled.insert(k.clone(), recorded.clone());
    let found = find(&tables, &MemoryKv::default(), 7, &k).await;
    assert_eq!(found, Ok(recorded), "the saved path, not the virtual one");
}
