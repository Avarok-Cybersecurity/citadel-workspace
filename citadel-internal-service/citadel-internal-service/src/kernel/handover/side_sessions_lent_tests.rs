//! A page keeps the sessions it signed in on an installed agent, for when that restarts.

use super::super::manifest::{Manifest, RecordDigest};
use super::super::ports::RecordPort;
use super::super::standby::Shelf;
use super::tests::{after_a_restart, keys, put, Pair, ALICE, SESSION};
use super::*;
use crate::kernel::kept_sessions::{MemoryShelf, SessionShelf};
use citadel_internal_service_types::LeaseHolder::InPageAgent;
use std::sync::Arc;

/// A page keeps the session it signed in for a restart: nothing of the agent's moves with it.
#[tokio::test]
async fn an_installed_agent_lends_a_session_and_keeps_its_lease() {
    let (pair, sessions) = signed_in_again().await;
    let before = pair.installed.side.manifest().await.unwrap();
    assert_eq!(keys(&lends(&pair, 8).await), []);
    let given = lends(&pair, ALICE).await;
    assert_eq!(keys(&given), [SESSION]);
    let after = pair.installed.side.manifest().await.unwrap();
    assert_eq!(after.lease, before.lease);
    let stamped = |manifest: &Manifest| {
        let mut stamps = manifest.stamps();
        let _session = stamps.remove(&SESSION);
        stamps.into_keys().collect::<Vec<_>>()
    };
    assert_eq!(stamped(&after), stamped(&before));

    // The agent restarts, and is given it back; one that ended there is not taken.
    sessions.remove(ALICE).await.unwrap();
    let mut alone = given;
    alone.lease = None;
    let taken = pair.installed.takes(alone.clone(), 3).await;
    assert_eq!(taken.written, [SESSION]);
    sessions.remove(ALICE).await.unwrap();
    pair.installed.side.stamp_sign_out(&[ALICE]).await.unwrap();
    assert_eq!(pair.installed.takes(alone, 4).await.written, []);
}

/// A browser took the accounts over meanwhile: what it wrote stays the newer.
#[tokio::test]
async fn a_session_lent_while_a_browser_writes_is_no_newer_than_it_was() {
    let (pair, _sessions) = signed_in_again().await;
    let mut manifest = pair.installed.side.manifest().await.unwrap();
    let writer = manifest.lease.as_mut().unwrap();
    writer.holder = InPageAgent;
    let was = RecordGeneration { lease: 5, seq: 3 };
    manifest.written(SESSION, was, None);
    pair.installed.side.save(&manifest).await.unwrap();
    let given = lends(&pair, ALICE).await;
    assert_eq!(given.records[0].generation, was);
    assert_eq!(given.records[0].bytes.as_deref(), Some(&b"mine"[..]));
}

/// The installed agent's sessions, in memory alone (kernel_side.rs `LiveSessions`).
struct Live(Arc<MemoryShelf>);

#[async_trait::async_trait]
impl RecordPort for Live {
    fn owns(&self, key: AccountRecordKey) -> bool {
        Shelf(self.0.clone()).owns(key)
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        Shelf(self.0.clone()).stored().await
    }

    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        Shelf(self.0.clone()).write(key, bytes).await
    }

    fn absent_but_not_removed(&self, key: AccountRecordKey) -> bool {
        self.owns(key)
    }
}

async fn signed_in_again() -> (Pair, Arc<MemoryShelf>) {
    let mut pair = after_a_restart().await;
    let sessions = Arc::new(MemoryShelf::default());
    put(&sessions, b"mine").await;
    let _one = pair.installed.side.ports.pop();
    let port = Arc::new(Live(sessions.clone()));
    pair.installed.side.ports.push(port);
    (pair, sessions)
}

/// To a page that has shown it has `cid`.
async fn lends(pair: &Pair, cid: u64) -> AccountRecords {
    let shown = Reach::Shown([cid].into());
    let given = pair.installed.side.give_kept_sessions(2, &shown).await;
    given.unwrap().records
}
