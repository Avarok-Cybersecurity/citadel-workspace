//! The sync over an in-memory list and server: the fake stands for the agent's store and the
//! server's `GetMutuals` (both I/O), so the decision runs unmocked.

use super::*;
use async_trait::async_trait;
use citadel_internal_service_types::{ContactRemovedBy, ContactsRemovedNotification};
use citadel_sdk::prelude::MutualPeer;
use citadel_sdk::types::proto::{EndedBy, EndedPair};
use parking_lot::Mutex;

fn peers(cids: &[u64]) -> Vec<MutualPeer> {
    cids.iter()
        .map(|&cid| MutualPeer {
            parent_icid: 0,
            cid,
            username: Some(format!("user{cid}")),
        })
        .collect()
}

struct Fake {
    local: Mutex<Vec<MutualPeer>>,
    server: Result<Vec<MutualPeer>, String>,
    /// What lands in the local list while the server is being asked.
    meanwhile: Option<Vec<MutualPeer>>,
    /// The server's answer to `GetEndedPairs`.
    ended: Result<Option<Vec<EndedPair>>, String>,
    told: Mutex<Vec<ContactsRemovedNotification>>,
}

impl Fake {
    fn new(local: &[u64], server: Result<&[u64], &str>) -> Self {
        Self {
            local: Mutex::new(peers(local)),
            server: server.map(peers).map_err(str::to_string),
            meanwhile: None,
            ended: Ok(None),
            told: Mutex::new(Vec::new()),
        }
    }

    fn local_cids(&self) -> Vec<u64> {
        self.local.lock().iter().map(|peer| peer.cid).collect()
    }
}

#[async_trait]
impl MutualsIo for Fake {
    async fn local(&self) -> Result<Vec<MutualPeer>, String> {
        Ok(self.local.lock().clone())
    }

    async fn server(&self) -> Result<Vec<MutualPeer>, String> {
        if let Some(meanwhile) = &self.meanwhile {
            *self.local.lock() = meanwhile.clone();
        }
        self.server.clone()
    }

    async fn store(&self, list: Vec<MutualPeer>) -> Result<(), String> {
        *self.local.lock() = list;
        Ok(())
    }

    async fn ended(&self) -> Result<Option<Vec<EndedPair>>, String> {
        self.ended.clone()
    }

    fn tell(&self, notice: ContactsRemovedNotification) {
        self.told.lock().push(notice);
    }
}

#[tokio::test]
async fn a_peer_the_local_list_lost_is_restored() {
    let io = Fake::new(&[1], Ok(&[1, 2]));
    let synced = sync_with(&io, 9, SyncCause::Connected).await.unwrap();
    assert_eq!(synced.restored, vec![2]);
    assert_eq!(io.local_cids(), vec![1, 2]);
}

#[tokio::test]
async fn a_server_that_cannot_be_asked_leaves_the_list_as_it_is() {
    let io = Fake::new(&[1, 2], Err("link down"));
    assert!(sync_with(&io, 9, SyncCause::Connected).await.is_err());
    assert_eq!(io.local_cids(), vec![1, 2]);
}

#[tokio::test]
async fn a_registration_that_lands_while_the_server_is_asked_is_kept() {
    let mut io = Fake::new(&[1], Ok(&[1]));
    io.meanwhile = Some(peers(&[1, 3]));
    sync_with(&io, 9, SyncCause::Connected).await.unwrap();
    assert_eq!(io.local_cids(), vec![1, 3]);
}

#[tokio::test]
async fn a_peer_the_server_no_longer_lists_is_removed_and_reported() {
    let io = Fake::new(&[1, 2], Ok(&[1]));
    let synced = sync_with(&io, 9, SyncCause::Connected).await.unwrap();
    assert_eq!(synced.removed, vec![2]);
    assert_eq!(io.local_cids(), vec![1]);
}

#[tokio::test]
async fn a_removed_contact_is_told_with_who_removed_it() {
    let mut io = Fake::new(&[1, 2], Ok(&[1]));
    io.ended = Ok(Some(vec![EndedPair {
        peer_cid: 2,
        ended_by: EndedBy::Peer,
        at_ms: 7,
    }]));
    sync_with(&io, 9, SyncCause::Connected).await.unwrap();
    let told = io.told.lock().clone();
    assert_eq!(told.len(), 1);
    let only = &told[0].removed[0];
    assert_eq!((told[0].cid, only.peer_cid), (9, 2));
    assert_eq!(only.peer_username.as_deref(), Some("user2"));
    assert_eq!(only.ended_by, Some(ContactRemovedBy::Peer));
}

#[tokio::test]
async fn a_removal_the_server_cannot_explain_is_still_told() {
    let mut io = Fake::new(&[1, 2], Ok(&[1]));
    io.ended = Err("link down".to_string());
    sync_with(&io, 9, SyncCause::Connected).await.unwrap();
    let told = io.told.lock().clone();
    assert_eq!(told[0].removed[0].ended_by, None);
    assert_eq!(io.local_cids(), [1]);
}

#[tokio::test]
async fn a_sync_that_removes_nothing_tells_nothing() {
    let io = Fake::new(&[1], Ok(&[1, 2]));
    sync_with(&io, 9, SyncCause::Connected).await.unwrap();
    assert!(io.told.lock().is_empty());
}
