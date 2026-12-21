//! The sync over an in-memory list and server: the fake stands for the agent's store and the
//! server's `GetMutuals` (both I/O), so the decision runs unmocked.

use super::*;
use async_trait::async_trait;
use citadel_sdk::prelude::MutualPeer;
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
}

impl Fake {
    fn new(local: &[u64], server: Result<&[u64], &str>) -> Self {
        Self {
            local: Mutex::new(peers(local)),
            server: server.map(peers).map_err(str::to_string),
            meanwhile: None,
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
