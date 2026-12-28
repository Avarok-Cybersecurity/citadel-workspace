//! What the browser's shelf keeps of a held session, as an agent of version 0.15.39 reads it.

use super::opfs_store::OpfsStore;
use super::*;
use crate::kernel::kept_sessions::record;
use crate::kernel::reconnect::{Credentials, Reauth};
use citadel_sdk::prelude::{
    default_session_security_settings, ConnectMode, PreSharedKey, SessionSecuritySettings, UdpMode,
};
use serde::{Deserialize, Serialize};

/// A kept session's file in that version.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Session {
    version: u8,
    cid: u64,
    username: String,
    credential: Vec<u8>,
    connect_mode: ConnectMode,
    udp_mode: UdpMode,
    keep_alive_timeout_ms: Option<u64>,
    session_security_settings: SessionSecuritySettings,
    server_password: Option<PreSharedKey>,
}

struct Shelved {
    store: Arc<OpfsStore>,
    shelf: BrowserShelf,
    cid: u64,
    opened: Credentials,
}

impl Shelved {
    fn record(&self, name: &str, held: Option<Vec<Vec<u8>>>) -> Zeroizing<Vec<u8>> {
        record::record(self.cid, name, &self.opened, held).unwrap()
    }

    fn file(&self) -> Vec<u8> {
        let files = self.store.files.lock();
        files[&format!("agent/sessions/{}.session", self.cid)].clone()
    }

    async fn held(&self) -> Option<Vec<Vec<u8>>> {
        let kept = self.shelf.load_all().await.unwrap();
        assert_eq!(kept.len(), 1);
        record::read(&kept[0].1).unwrap().held_tokens
    }
}

fn hashes() -> Option<Vec<Vec<u8>>> {
    Some(vec![vec![7u8; 32]])
}

/// A held session on the shelf.
async fn shelved() -> Shelved {
    let credential = crate::kernel::resume::test_support::credential(3_600).await;
    let store = Arc::new(OpfsStore::default());
    let one = Shelved {
        shelf: BrowserShelf::within(BrowserRecords::in_store(store.clone(), "agent".to_string())),
        store,
        cid: credential.cid(),
        opened: Credentials {
            reauth: Reauth::Resume(credential),
            connect_mode: ConnectMode::Standard { force_login: true },
            udp_mode: UdpMode::Disabled,
            keep_alive_timeout: None,
            session_security_settings: default_session_security_settings(),
            server_password: None,
            connect_request_id: uuid::Uuid::new_v4(),
        },
    };
    let record = one.record("alice", hashes());
    one.shelf.put(one.cid, record).await.unwrap();
    one
}

#[tokio::test]
async fn a_held_session_reads_in_0_15_39_and_is_held_here() {
    let one = shelved().await;
    let read: Session = serde_json::from_slice(&one.file()).unwrap();
    assert_eq!(serde_json::to_vec(&read).unwrap(), one.file());
    assert_eq!(one.held().await, hashes());
}

#[tokio::test]
async fn hashes_beside_a_session_that_was_written_again_are_not_its_own() {
    let one = shelved().await;
    let path = format!("agent/sessions/{}.session", one.cid);
    let again = one.record("alice again", None).to_vec();
    let _before = one.store.files.lock().insert(path, again);
    assert_eq!(one.held().await, None);
}

#[tokio::test]
async fn hashes_go_with_the_hold_and_with_the_session() {
    let one = shelved().await;
    let plain = one.record("alice", None);
    one.shelf.put(one.cid, plain).await.unwrap();
    assert_eq!(one.store.files.lock().len(), 1);
    let held = one.record("alice", hashes());
    one.shelf.put(one.cid, held).await.unwrap();
    assert_eq!(one.store.files.lock().len(), 2);
    one.shelf.remove(one.cid).await.unwrap();
    assert!(one.store.files.lock().is_empty());
}
