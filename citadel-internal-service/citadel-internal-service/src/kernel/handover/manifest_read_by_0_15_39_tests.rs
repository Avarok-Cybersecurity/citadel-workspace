//! The stored list as an agent of version 0.15.39 reads it: that version's own names, and no field
//! or name beside them.

use super::super::roots_support::agent;
use super::*;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{AccountRecord, WriterLease};
use serde::{Deserialize, Serialize};

/// `AccountRecordKey` of that version.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
enum Name {
    RevfsVault,
    Identity,
    PeerPins,
    Account { cid: u64 },
    MailboxKey { cid: u64 },
    KeptSession { cid: u64 },
    DeviceStandings,
    PageValues,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct List {
    lease: Option<WriterLease>,
    stamps: Vec<(Name, super::super::manifest::Stamp)>,
}

#[tokio::test]
async fn what_either_agent_stores_reads_and_is_written_again_byte_for_byte() {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(7, &[1, 2]).await;
    browser.has(7, &[1]).await;
    installed.takes_the_lease(1).await;
    let (lent, _) = installed.lend(2).await.unwrap();
    let file_keys = |one: &AccountRecord| one.key == AccountRecordKey::FileKeys;
    assert!(lent.records.iter().any(file_keys));
    browser.follows(lent, 3).await.unwrap();
    let given = browser.side.give(None, 4, &Reach::Every).await.unwrap();
    assert!(given.records.records.iter().any(file_keys));
    installed.takes(given.records, 5).await;
    for side in [&installed.side, &browser.side] {
        let stored = side.manifest.load().await.unwrap().unwrap();
        let list: List = serde_json::from_slice(&stored).unwrap();
        assert!(list.stamps.contains(&(
            Name::Account { cid: 7 },
            side.manifest().await.unwrap().stamps()[&AccountRecordKey::Account { cid: 7 }]
        )));
        assert_eq!(serde_json::to_vec(&list).unwrap(), stored);
    }
}

/// That version gives nothing back from a browser that is not the writer where a stamp names
/// something that is gone, unless it is a session.
#[tokio::test]
async fn a_browser_that_let_its_vault_go_has_no_stamp_of_it() {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    browser.has(7, &[1]).await;
    let _lease = browser.side.claim(1, 1).await.unwrap();
    let given = browser.side.give(None, 2, &Reach::Every).await.unwrap();
    let vault = AccountRecordKey::RevfsVault;
    assert!(browser.side.manifest().await.unwrap().has(vault));
    installed.takes(given.records, 3).await;
    let (lent, _) = installed.lend(4).await.unwrap();
    browser.follows(lent, 5).await.unwrap();
    assert!(!browser.has_a_vault().await);
    let manifest = browser.side.manifest().await.unwrap();
    assert!(!manifest.has(vault));
    // It knows the file keys by no name, so it does not miss them.
    let mut gone = manifest.changed(&browser.side.stored().await.unwrap());
    gone.remove(&AccountRecordKey::FileKeys);
    assert_eq!(gone.into_iter().collect::<Vec<_>>(), []);
}
