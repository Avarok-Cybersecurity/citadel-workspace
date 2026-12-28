//! A handover between two sides over in-memory ports: the store-independent rules applied end
//! to end. The real stores are exercised by standby_tests.rs and the browser e2e.

use super::*;
use crate::kernel::handover::manifest::RecordDigest;
use crate::kernel::handover::manifest_store::MemoryManifest;
use crate::kernel::handover::ports::Stored;
use async_trait::async_trait;
use citadel_internal_service_types::{AccountRecordKey, LeaseHolder::*, WriterLease};
use parking_lot::Mutex;

pub(crate) const ALICE: AccountRecordKey = AccountRecordKey::Account { cid: 7 };
const ALICE_SESSION: AccountRecordKey = AccountRecordKey::KeptSession { cid: 7 };
pub(super) const VAULT: AccountRecordKey = AccountRecordKey::RevfsVault;
/// A vault the importing side cannot take (kernel_side's port refuses one that is not whole keys).
pub(super) const UNREADABLE_VAULT: &[u8] = b"unreadable vault";
pub(crate) const TTL: u64 = 15_000;

#[derive(Default)]
pub(crate) struct MapPort(
    Mutex<Stored>,
    Mutex<Vec<AccountRecordKey>>,
    Mutex<BTreeSet<AccountRecordKey>>,
);

impl MapPort {
    /// `key` was held in memory and is gone with the process.
    pub(crate) fn loses(&self, key: AccountRecordKey) {
        let _gone = self.0.lock().remove(&key);
        let _new = self.2.lock().insert(key);
    }
}

#[async_trait]
impl RecordPort for MapPort {
    fn owns(&self, _key: AccountRecordKey) -> bool {
        true
    }
    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(self.0.lock().clone())
    }
    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        self.1.lock().push(key);
        if key == VAULT && bytes.as_deref() == Some(UNREADABLE_VAULT) {
            return Err((HandoverRefusal::Store, "not whole keys".into()));
        }
        let digest = super::super::manifest::digest(bytes.as_deref());
        match bytes {
            Some(bytes) => drop(self.0.lock().insert(key, bytes)),
            None => drop(self.0.lock().remove(&key)),
        }
        Ok(digest)
    }
    fn absent_but_not_removed(&self, key: AccountRecordKey) -> bool {
        self.2.lock().contains(&key)
    }
    fn same_account(&self, _own: &[u8], _theirs: &[u8]) -> Result<bool, Refusal> {
        Ok(true)
    }
}

pub(crate) fn side(me: LeaseHolder) -> (HandoverSide, Arc<MapPort>) {
    let port = Arc::new(MapPort::default());
    let side = HandoverSide {
        me,
        ports: vec![port.clone()],
        manifest: Arc::new(MemoryManifest::default()),
    };
    (side, port)
}

pub(crate) fn put(port: &MapPort, key: AccountRecordKey, bytes: &[u8]) {
    let _ = port.0.lock().insert(key, bytes.to_vec());
}

pub(crate) fn held(port: &MapPort, key: AccountRecordKey) -> Option<Vec<u8>> {
    port.0.lock().get(&key).cloned()
}

#[tokio::test]
async fn the_browser_hands_over_and_the_agent_mirrors_back() {
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    browser.claim(1_000, TTL).await.unwrap();
    put(&browser_store, ALICE, b"alice signed up in the browser");
    put(&browser_store, ALICE_SESSION, b"resume credential");

    let handed = browser.export(None, 2_000).await.unwrap();
    let (lease, written) = agent
        .import(handed, LeaseIntent::TakeLease { ttl_ms: TTL }, 2_000)
        .await
        .unwrap();
    assert_eq!((lease.holder, lease.generation), (InstalledAgent, 2_001));
    assert_eq!(written, vec![ALICE, ALICE_SESSION]);

    put(
        &agent_store,
        ALICE_SESSION,
        b"credential the agent's sign-in drew",
    );
    let mirror = agent.export(Some(TTL), 3_000).await.unwrap();
    assert_eq!(mirror.lease.unwrap().expires_at_ms, 3_000 + TTL, "renewed");
    let (followed, _) = browser
        .import(mirror, LeaseIntent::FollowLease, 3_000)
        .await
        .unwrap();
    assert_eq!(
        followed,
        WriterLease {
            expires_at_ms: 3_000 + TTL,
            ..lease
        }
    );
    assert_eq!(
        held(&browser_store, ALICE_SESSION).as_deref(),
        Some(&b"credential the agent's sign-in drew"[..])
    );
}

#[tokio::test]
async fn after_the_agent_lapses_the_browser_continues_and_its_newer_records_win() {
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    put(&agent_store, ALICE, b"v1");
    let first = agent.export(None, 0).await.unwrap();
    let _ = agent
        .import(
            AccountRecords {
                lease: None,
                records: vec![],
                removed: None,
                settled: None,
                another: None,
            },
            LeaseIntent::TakeLease { ttl_ms: TTL },
            0,
        )
        .await
        .unwrap();
    let _ = browser.import(first, LeaseIntent::FollowLease, 0).await;
    let mirror = agent.export(Some(TTL), 10).await.unwrap();
    browser
        .import(mirror, LeaseIntent::FollowLease, 10)
        .await
        .unwrap();

    assert!(browser.claim(10 + TTL - 1, TTL).await.is_err(), "unexpired");
    let taken = browser.claim(10 + TTL, TTL).await.unwrap();
    put(&browser_store, ALICE, b"v2 written by the browser");
    put(&agent_store, ALICE, b"v1b written by the lapsed agent");
    agent.restarted(19_000).await.unwrap();

    let newer = browser.export(None, 20_000).await.unwrap();
    agent
        .import(newer, LeaseIntent::TakeLease { ttl_ms: TTL }, 20_000)
        .await
        .unwrap();
    assert_eq!(
        held(&agent_store, ALICE).as_deref(),
        Some(&b"v2 written by the browser"[..])
    );
    assert!(agent.lease().await.unwrap().unwrap().generation > taken.generation);
}

#[tokio::test]
async fn an_older_generation_never_overwrites_a_newer_one() {
    let (a, a_store) = side(InPageAgent);
    let (b, b_store) = side(InstalledAgent);
    put(&a_store, ALICE, b"old");
    let old = a.export(None, 0).await.unwrap();
    put(&b_store, ALICE, b"new");
    b.import(
        AccountRecords {
            lease: None,
            records: vec![],
            removed: None,
            settled: None,
            another: None,
        },
        LeaseIntent::TakeLease { ttl_ms: TTL },
        0,
    )
    .await
    .unwrap();
    let _newer = b.export(None, 0).await.unwrap();
    b.import(old, LeaseIntent::TakeLease { ttl_ms: TTL }, 0)
        .await
        .unwrap();
    assert_eq!(held(&b_store, ALICE).as_deref(), Some(&b"new"[..]));
}

#[tokio::test]
async fn a_follower_that_changed_a_record_reports_two_writers_and_exports_nothing() {
    let (agent, _agent_store) = side(InstalledAgent);
    let (browser, browser_store) = side(InPageAgent);
    agent
        .import(
            AccountRecords {
                lease: None,
                records: vec![],
                removed: None,
                settled: None,
                another: None,
            },
            LeaseIntent::TakeLease { ttl_ms: TTL },
            0,
        )
        .await
        .unwrap();
    browser
        .import(
            agent.export(None, 0).await.unwrap(),
            LeaseIntent::FollowLease,
            0,
        )
        .await
        .unwrap();
    put(&browser_store, ALICE, b"written without the lease");
    let refused = browser.export(None, 1).await.unwrap_err();
    assert_eq!(refused.0, HandoverRefusal::TwoWriters);
}

#[tokio::test]
async fn a_refused_lease_writes_nothing() {
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    put(&agent_store, ALICE, b"a");
    agent
        .import(
            AccountRecords {
                lease: None,
                records: vec![],
                removed: None,
                settled: None,
                another: None,
            },
            LeaseIntent::TakeLease { ttl_ms: TTL },
            0,
        )
        .await
        .unwrap();
    let current = agent.export(None, 0).await.unwrap();
    browser.claim(0, TTL).await.unwrap();
    browser.claim(1, TTL).await.unwrap();
    browser.claim(2, TTL).await.unwrap();
    let refused = browser
        .import(current, LeaseIntent::FollowLease, 3)
        .await
        .unwrap_err();
    assert_eq!(refused.0, HandoverRefusal::LeaseHeld);
    assert!(browser_store.1.lock().is_empty(), "nothing was written");
}

#[tokio::test]
async fn the_vault_is_written_before_any_account_and_a_refused_one_stops_the_import() {
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    put(&browser_store, ALICE, b"sealed under the browser's vault");
    put(&browser_store, VAULT, UNREADABLE_VAULT);
    put(&agent_store, VAULT, b"agent vault");
    let handed = browser.export(None, 0).await.unwrap();
    let refused = agent
        .import(handed, LeaseIntent::TakeLease { ttl_ms: TTL }, 0)
        .await
        .unwrap_err();
    assert_eq!(refused.0, HandoverRefusal::Store);
    assert_eq!(
        *agent_store.1.lock(),
        vec![VAULT],
        "no account was written first"
    );
}
