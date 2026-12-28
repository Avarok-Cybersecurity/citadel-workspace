//! The installed agent holds the lease, a page mirrors it into the browser's standby, and the agent
//! restarts (an update, or any restart). Its sessions and their resume credentials were in its
//! memory alone, so the standby's copy is the only one left: a mirror must not erase it, and the
//! page gives it back. A session that ended in the agent still reaches the standby as a removal.

use super::tests::{MapPort, TTL};
use super::*;
use crate::kernel::handover::manifest::{digest, RecordDigest};
use crate::kernel::handover::manifest_store::MemoryManifest;
use crate::kernel::handover::ports::Stored;
use async_trait::async_trait;
use citadel_internal_service_types::AccountRecordKey;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use parking_lot::Mutex;
use std::collections::BTreeSet;

const ALICE: AccountRecordKey = AccountRecordKey::KeptSession { cid: 7 };
const BOB: AccountRecordKey = AccountRecordKey::KeptSession { cid: 9 };
const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };

/// One process's live sessions: gone with the process, as the installed agent's are. A record
/// written signs its session in at once; one ended here is remembered until the process ends.
#[derive(Default)]
struct LiveSessions {
    live: Mutex<Stored>,
    ended: Mutex<BTreeSet<AccountRecordKey>>,
}

impl LiveSessions {
    fn sign_out(&self, key: AccountRecordKey) {
        let _gone = self.live.lock().remove(&key);
        let _new = self.ended.lock().insert(key);
    }
}

#[async_trait]
impl RecordPort for LiveSessions {
    fn owns(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::KeptSession { .. })
    }
    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(self.live.lock().clone())
    }
    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        match bytes {
            Some(bytes) => drop(self.live.lock().insert(key, bytes)),
            None => self.sign_out(key),
        }
        Ok(digest(self.live.lock().get(&key).map(Vec::as_slice)))
    }
    fn absent_but_not_removed(&self, key: AccountRecordKey) -> bool {
        !self.ended.lock().contains(&key)
    }
}

/// The installed agent as one process: its sessions in memory, its manifest and accounts on disk.
fn process(manifest: &Arc<MemoryManifest>) -> (HandoverSide, Arc<LiveSessions>) {
    let accounts = MapPort::default();
    for cid in [7, 9] {
        super::tests::put(&accounts, AccountRecordKey::Account { cid }, b"the account");
    }
    process_with(manifest, accounts)
}

fn process_with(
    manifest: &Arc<MemoryManifest>,
    accounts: MapPort,
) -> (HandoverSide, Arc<LiveSessions>) {
    let sessions = Arc::new(LiveSessions::default());
    let side = HandoverSide {
        me: InstalledAgent,
        ports: vec![sessions.clone(), Arc::new(accounts)],
        manifest: manifest.clone(),
    };
    (side, sessions)
}

fn held(standby: &MapPort, key: AccountRecordKey) -> bool {
    super::tests::held(standby, key).is_some()
}

async fn mirror(agent: &HandoverSide, standby: &HandoverSide, now_ms: u64) {
    let records = agent.export(Some(TTL), now_ms).await.unwrap();
    standby
        .import(records, LeaseIntent::FollowLease, now_ms)
        .await
        .unwrap();
}

/// What the page gives back: the standby's kept sessions, under the lease it follows.
async fn give_back(
    standby: &HandoverSide,
    agent: &HandoverSide,
    now_ms: u64,
) -> Vec<AccountRecordKey> {
    let mut records = standby.export(None, now_ms).await.unwrap();
    records
        .records
        .retain(|record| matches!(record.key, AccountRecordKey::KeptSession { .. }));
    agent.import(records, TAKE, now_ms).await.unwrap().1
}

/// Signed in on the installed agent, mirrored, and then the agent restarted: a new process over the
/// same manifest, with no session.
async fn restarted() -> (HandoverSide, Arc<LiveSessions>, HandoverSide, Arc<MapPort>) {
    let disk = Arc::new(MemoryManifest::default());
    let (agent, sessions) = process(&disk);
    let nothing = AccountRecords {
        lease: None,
        records: vec![],
        removed: None,
        settled: None,
        another: None,
    };
    let _taken = agent.import(nothing, TAKE, 1_000).await.unwrap();
    for key in [ALICE, BOB] {
        let _stored = sessions
            .write(key, Some(b"resume credential".to_vec()))
            .await;
    }
    let (standby, standby_store) = super::tests::side(InPageAgent);
    mirror(&agent, &standby, 2_000).await;
    assert!(held(&standby_store, ALICE) && held(&standby_store, BOB));
    drop((agent, sessions));
    let (agent, sessions) = process(&disk);
    (agent, sessions, standby, standby_store)
}

#[tokio::test]
async fn a_restarted_agent_gets_its_sessions_back_from_the_standby_that_mirrored_it() {
    let (agent, sessions, standby, standby_store) = restarted().await;
    assert_eq!(give_back(&standby, &agent, 60_000).await, vec![ALICE, BOB]);
    assert_eq!(sessions.live.lock().len(), 2, "both signed in again");
    mirror(&agent, &standby, 61_000).await;
    assert!(held(&standby_store, ALICE) && held(&standby_store, BOB));
}

#[tokio::test]
async fn a_mirror_from_a_restarted_agent_keeps_the_browsers_copy_and_a_sign_out_still_reaches_it() {
    let (agent, sessions, standby, standby_store) = restarted().await;
    mirror(&agent, &standby, 60_000).await;
    assert!(
        held(&standby_store, ALICE) && held(&standby_store, BOB),
        "the restart lost them; nobody signed them out"
    );
    assert_eq!(give_back(&standby, &agent, 61_000).await, vec![ALICE, BOB]);

    sessions.sign_out(BOB);
    mirror(&agent, &standby, 62_000).await;
    assert!(held(&standby_store, ALICE));
    assert!(!held(&standby_store, BOB), "a sign-out is a removal");
}

/// The server refused what was taken, or did not answer until the agent gave up.
#[tokio::test]
async fn a_session_that_came_to_nothing_is_not_tried_over_and_over() {
    let (agent, sessions, standby, _) = restarted().await;
    assert_eq!(give_back(&standby, &agent, 60_000).await, vec![ALICE, BOB]);
    sessions.sign_out(ALICE);
    for now_ms in [61_000, 62_000] {
        assert!(give_back(&standby, &agent, now_ms).await.is_empty());
    }
    assert!(!sessions.live.lock().contains_key(&ALICE));

    let accounts = MapPort::default();
    super::tests::put(
        &accounts,
        AccountRecordKey::Account { cid: 7 },
        b"the account",
    );
    let sessions = Arc::new(LiveSessions::default());
    let next = HandoverSide {
        me: InstalledAgent,
        ports: vec![sessions.clone(), Arc::new(accounts)],
        manifest: agent.manifest.clone(),
    };
    assert!(give_back(&standby, &next, 63_000).await.is_empty());
    assert!(sessions.live.lock().is_empty());
}

/// The same, given to an agent whose accounts did not come back with it.
#[tokio::test]
async fn an_agent_without_the_accounts_takes_no_session_of_them_and_the_browser_keeps_both() {
    let (_agent, _sessions, standby, standby_store) = restarted().await;
    let disk = Arc::new(MemoryManifest::default());
    let (agent, sessions) = process_with(&disk, MapPort::default());
    assert!(give_back(&standby, &agent, 60_000).await.is_empty());
    assert!(sessions.live.lock().is_empty());
    assert!(held(&standby_store, ALICE) && held(&standby_store, BOB));
}

#[path = "lease_stuck_tests.rs"]
mod lease_stuck_tests;
