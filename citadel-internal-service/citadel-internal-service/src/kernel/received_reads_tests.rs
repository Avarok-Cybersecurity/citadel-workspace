use super::*;
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::received_files;
use crate::kernel::requests::file::file_identity::identify;
use parking_lot::Mutex;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

const ME: LeaseHolder = LeaseHolder::InstalledAgent;

/// The sessions' tables as a set of (cid, key): what `resolve` asks and fills.
#[derive(Default)]
struct Tables(Mutex<HashSet<(u64, PulledKey)>>);

impl ReceivedTables for Tables {
    fn holds(&self, cid: u64, key: &PulledKey) -> bool {
        self.0.lock().contains(&(cid, key.clone()))
    }
    fn load(&self, cid: u64, key: &PulledKey, _file: Recorded) -> Result<(), String> {
        self.0.lock().insert((cid, key.clone()));
        Ok(())
    }
}

fn key(peer: u64, path: &str) -> PulledKey {
    PulledKey {
        peer_cid: Some(peer),
        virtual_directory: PathBuf::from(path),
        transfer: None,
    }
}

#[tokio::test]
async fn after_a_restart_a_received_file_is_readable_from_the_account_store() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("photo.png");
    std::fs::write(&file, b"png").unwrap();
    let store = MemoryKv::default();
    received_files::record(
        &store,
        ME,
        9,
        Recorded {
            saved: file.clone(),
            identity: identify(&file).unwrap(),
            transfer: None,
        },
        1,
        &|_: &Path| true,
    )
    .await
    .unwrap();
    // A fresh process: the session's table is empty.
    let tables = Tables::default();
    let k = key(9, file.to_str().unwrap());
    assert_eq!(
        resolve(&tables, &store, ME, 7, &k).await,
        Ok(Resolved::Here)
    );
    assert!(tables.holds(7, &k), "loaded into the session's table");
}

#[tokio::test]
async fn a_file_never_received_or_from_someone_else_is_not_resolved() {
    let store = MemoryKv::default();
    let tables = Tables::default();
    assert_eq!(
        resolve(&tables, &store, ME, 7, &key(9, "/t/9/x.png")).await,
        Ok(Resolved::Never)
    );
    let unnamed = PulledKey {
        peer_cid: None,
        virtual_directory: PathBuf::from("/t/9/x.png"),
        transfer: None,
    };
    assert_eq!(
        resolve(&tables, &store, ME, 7, &unnamed).await,
        Ok(Resolved::Never)
    );
}

#[test]
fn no_window_may_name_a_received_record() {
    assert!(crate::kernel::requests::local_db::reserved_key("received:9:/t/9/x.png").is_some());
}
