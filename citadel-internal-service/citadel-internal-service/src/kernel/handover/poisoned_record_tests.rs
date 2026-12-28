//! A mirror that meets one record the standby cannot write. Before, the import stopped there:
//! every record after it stayed as it was, and so did the lease, on every mirror, for good, so a
//! browser's copy and the lease it knew of froze weeks in the past under an agent that mirrored
//! every ten seconds. Now the rest land, the writer's lease is followed, the refusal names the
//! record, and the record is tried again. A hand-over (TakeLease) is still all or nothing.

use super::tests::{held, put, side, ALICE, TTL, UNREADABLE_VAULT, VAULT};
use super::*;
use citadel_internal_service_types::AccountRecordKey;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};

/// Sorts after the vault and the account, so it is written after the record that fails.
const PINS: AccountRecordKey = AccountRecordKey::PeerPins;
const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };

/// An agent that is the writer, holding a vault the standby cannot take beside two records it can.
async fn agent_with_a_poisoned_record() -> (HandoverSide, Arc<super::tests::MapPort>) {
    let (agent, store) = side(InstalledAgent);
    let nothing = AccountRecords {
        lease: None,
        records: vec![],
        removed: None,
        settled: None,
        another: None,
    };
    let _taken = agent.import(nothing, TAKE, 1_000).await.unwrap();
    put(&store, VAULT, UNREADABLE_VAULT);
    put(&store, ALICE, b"alice's account");
    put(&store, PINS, b"pins");
    (agent, store)
}

#[tokio::test]
async fn a_mirror_lands_every_record_it_can_and_follows_the_lease_past_one_it_cannot() {
    let (agent, _agent_store) = agent_with_a_poisoned_record().await;
    let (standby, standby_store) = side(InPageAgent);
    let records = agent.export(Some(TTL), 2_000).await.unwrap();
    let lease = records.lease.unwrap();

    let refused = standby
        .import(records, LeaseIntent::FollowLease, 2_000)
        .await
        .unwrap_err();
    assert_eq!(refused.0, HandoverRefusal::Store);
    assert!(
        refused.1.contains("1 of 3")
            && refused.1.contains("RevfsVault")
            && refused.1.contains("not whole keys"),
        "the refusal names the record and why: {}",
        refused.1
    );
    assert_eq!(
        held(&standby_store, VAULT),
        None,
        "the poisoned one is not written"
    );
    assert_eq!(
        held(&standby_store, ALICE).as_deref(),
        Some(&b"alice's account"[..])
    );
    assert_eq!(
        held(&standby_store, PINS).as_deref(),
        Some(&b"pins"[..]),
        "a record after the poisoned one lands too"
    );
    assert_eq!(
        standby.lease().await.unwrap(),
        Some(lease),
        "the standby knows the writer and how long its lease runs"
    );
}

#[tokio::test]
async fn the_record_that_failed_is_tried_again_and_lands_once_it_can_be_written() {
    let (agent, agent_store) = agent_with_a_poisoned_record().await;
    let (standby, standby_store) = side(InPageAgent);
    let first = agent.export(Some(TTL), 2_000).await.unwrap();
    let _refused = standby
        .import(first, LeaseIntent::FollowLease, 2_000)
        .await
        .unwrap_err();

    // Still poisoned: still refused, still named, and nothing else is written twice.
    let again = agent.export(Some(TTL), 3_000).await.unwrap();
    let refused = standby
        .import(again, LeaseIntent::FollowLease, 3_000)
        .await
        .unwrap_err();
    assert!(
        refused.1.contains("1 of 1"),
        "only the failed record is left: {}",
        refused.1
    );

    put(&agent_store, VAULT, b"whole keys");
    let healed = agent.export(Some(TTL), 4_000).await.unwrap();
    let (_lease, written) = standby
        .import(healed, LeaseIntent::FollowLease, 4_000)
        .await
        .unwrap();
    assert_eq!(written, vec![VAULT]);
    assert_eq!(
        held(&standby_store, VAULT).as_deref(),
        Some(&b"whole keys"[..])
    );
}

#[tokio::test]
async fn a_hand_over_is_still_all_or_nothing() {
    let (browser, browser_store) = side(InPageAgent);
    browser.claim(1_000, TTL).await.unwrap();
    put(&browser_store, VAULT, UNREADABLE_VAULT);
    put(&browser_store, PINS, b"pins");
    let (agent, agent_store) = side(InstalledAgent);
    let handed = browser.export(None, 2_000).await.unwrap();

    let refused = agent.import(handed, TAKE, 2_000).await.unwrap_err();
    assert_eq!(refused.0, HandoverRefusal::Store);
    assert_eq!(
        held(&agent_store, PINS),
        None,
        "nothing after the record that failed"
    );
    assert_eq!(
        agent.lease().await.unwrap(),
        None,
        "and the lease is not taken"
    );
}
