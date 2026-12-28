//! A browser gives its kept sessions to an installed agent that restarted, whatever else either
//! of them holds.

use super::super::manifest::Manifest;
use super::super::ports::store_error;
use super::super::roots_support::{agent, Agent};
use super::super::single_port::{BoxFuture, SinglePort};
use super::super::standby::Shelf;
use super::*;
use crate::kernel::kept_sessions::{MemoryShelf, SessionShelf};
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{AccountRecord, HandoverRefusal, RecordGeneration};
use parking_lot::Mutex;
use std::sync::Arc;

pub(super) const ALICE: u64 = 7;
pub(super) const SESSION: AccountRecordKey = AccountRecordKey::KeptSession { cid: ALICE };

/// `agent` with one more record, as its store or its memory has it.
fn with_record(agent: &mut Agent, key: AccountRecordKey) -> Arc<Mutex<Option<Vec<u8>>>> {
    let held: Arc<Mutex<Option<Vec<u8>>>> = Default::default();
    let (read, write) = (held.clone(), held.clone());
    agent.side.ports.push(Arc::new(SinglePort {
        key,
        load: move || -> BoxFuture<'static, _> {
            let now = read.lock().clone();
            Box::pin(async move { Ok(now) })
        },
        save: move |bytes: Vec<u8>| -> BoxFuture<'static, _> {
            *write.lock() = Some(bytes);
            Box::pin(async move { Ok(()) })
        },
    }));
    held
}

pub(super) async fn put(shelf: &MemoryShelf, record: &[u8]) {
    let record = zeroize::Zeroizing::new(record.to_vec());
    shelf.put(ALICE, record).await.unwrap();
}

pub(super) struct Pair {
    pub(super) installed: Agent,
    browser: Agent,
    shelf: Arc<MemoryShelf>,
    theirs: Arc<Mutex<Option<Vec<u8>>>>,
    values: [Arc<Mutex<Option<Vec<u8>>>>; 2],
}

/// A browser that follows the installed agent, with its session as it was stamped; the agent
/// restarted and has no session. Its account, vault and page values are not the browser's.
pub(super) async fn after_a_restart() -> Pair {
    let (mut installed, mut browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    let values =
        [&mut installed, &mut browser].map(|side| with_record(side, AccountRecordKey::PageValues));
    let theirs = with_record(&mut installed, SESSION);
    let shelf = Arc::new(MemoryShelf::default());
    browser.side.ports.push(Arc::new(Shelf(shelf.clone())));
    installed.has(ALICE, &[1, 2]).await;
    browser.has(ALICE, &[3]).await;
    *values[0].lock() = Some(b"the agent's".to_vec());
    *values[1].lock() = Some(b"the browser's".to_vec());
    put(&shelf, b"kept").await;
    installed.takes_the_lease(1).await;
    let mut manifest = Manifest::default();
    manifest.lease = installed.side.lease().await.unwrap();
    let generation = RecordGeneration { lease: 1, seq: 1 };
    manifest.written(SESSION, generation, digest(Some(b"kept")));
    browser.side.save(&manifest).await.unwrap();
    Pair {
        installed,
        browser,
        shelf,
        theirs,
        values,
    }
}

async fn gives(pair: &Pair) -> Result<AccountRecords, Refusal> {
    let given = pair.browser.side.give_kept_sessions(2, &Reach::Every);
    Ok(given.await?.records)
}

pub(super) fn keys(records: &AccountRecords) -> Vec<AccountRecordKey> {
    records.records.iter().map(|record| record.key).collect()
}

#[tokio::test]
async fn the_session_alone_is_given_and_the_agent_keeps_everything_else_it_has() {
    let pair = after_a_restart().await;
    let full = pair.browser.side.give(None, 2, &Reach::Every).await;
    assert_eq!(full.err().unwrap().0, HandoverRefusal::TwoWriters);
    let given = gives(&pair).await.unwrap();
    assert_eq!(keys(&given), [SESSION]);
    let mut before = pair.installed.side.stored().await.unwrap();
    let taken = pair.installed.takes(given, 2).await;
    assert_eq!(taken.written, [SESSION]);
    let mut after = pair.installed.side.stored().await.unwrap();
    assert_eq!(after.remove(&SESSION).as_deref(), Some(&b"kept"[..]));
    assert_eq!(before.remove(&SESSION), None);
    assert!(before.len() >= 3, "{:?}", before.keys());
    assert!(
        before == after,
        "the agent's other records are as they were"
    );
    assert_eq!(pair.installed.opens(ALICE).await, [1, 2]);
    assert_eq!(
        pair.values[1].lock().as_deref(),
        Some(&b"the browser's"[..])
    );
}

#[tokio::test]
async fn a_session_the_agent_has_a_later_one_of_is_not_taken() {
    let pair = after_a_restart().await;
    *pair.theirs.lock() = Some(b"later".to_vec());
    let lent = pair.installed.lend(2).await.unwrap().0;
    assert!(keys(&lent).contains(&SESSION));
    let taken = pair.installed.takes(gives(&pair).await.unwrap(), 3).await;
    assert_eq!(taken.written, []);
    assert_eq!(pair.theirs.lock().as_deref(), Some(&b"later"[..]));
}

#[tokio::test]
async fn a_session_the_browser_changed_itself_is_refused() {
    let pair = after_a_restart().await;
    put(&pair.shelf, b"changed").await;
    let (reason, why) = gives(&pair).await.unwrap_err();
    assert_eq!(reason, HandoverRefusal::TwoWriters);
    assert!(why.starts_with("KeptSession"), "{why}");
}

#[tokio::test]
async fn a_record_that_does_not_read_keeps_no_session_back() {
    let mut pair = after_a_restart().await;
    pair.browser.side.ports.push(Arc::new(SinglePort {
        key: AccountRecordKey::Identity,
        load: || -> BoxFuture<'static, _> {
            Box::pin(async { Err(store_error("the disk is gone")) })
        },
        save: |_: Vec<u8>| -> BoxFuture<'static, _> { Box::pin(async { Ok(()) }) },
    }));
    assert_eq!(keys(&gives(&pair).await.unwrap()), [SESSION]);
}

/// Each drew a vault key before they met: a ring written here keeps this side's key first, and is
/// stamped as it was sent.
#[tokio::test]
async fn a_vault_ring_of_both_sides_keys_keeps_no_session_back() {
    let pair = after_a_restart().await;
    let ring = pair.installed.vault().keys().await.unwrap().encode();
    let copy = AccountRecords {
        lease: pair.installed.side.lease().await.unwrap(),
        records: vec![AccountRecord {
            key: AccountRecordKey::RevfsVault,
            generation: RecordGeneration { lease: 1, seq: 2 },
            bytes: Some(ring.to_vec()),
        }],
        removed: None,
        settled: None,
        another: None,
    };
    let taken = pair.browser.follows(copy, 2).await.unwrap();
    assert_eq!(taken.written, [AccountRecordKey::RevfsVault]);
    let full = pair.browser.side.give(None, 3, &Reach::Every).await;
    let (reason, why) = full.err().unwrap();
    assert_eq!(reason, HandoverRefusal::TwoWriters);
    assert!(why.starts_with("RevfsVault"), "{why}");
    assert_eq!(keys(&gives(&pair).await.unwrap()), [SESSION]);
}
