//! One row per message: what that buys, and the migration from one blob.

use super::map_channel::MapChannel;
use super::through_any_channel::{message, notification};
use super::*;
use crate::messenger::stored_map::{self, State};
use intersession_layer_messaging::platform_timestamp_millis;
use std::collections::HashMap;

fn ids(messages: &[WrappedMessage]) -> Vec<u64> {
    let mut ids: Vec<u64> = messages.iter().map(|m| m.message_id).collect();
    ids.sort();
    ids
}

/// Storing a message writes that message's row and nothing else -- the blob
/// format rewrote the whole queue on every store and every clear.
#[citadel_io::tokio::test]
async fn a_store_or_a_clear_touches_only_its_own_row() {
    let channel = MapChannel::default();
    let backend = CitadelWorkspaceBackend::with_channel(7, channel.clone());
    for id in 1..=3 {
        backend.store_outbound(message(id, 9)).await.unwrap();
    }
    backend
        .clear_message_outbound(PeerAddress::first_device(9), 2)
        .await
        .unwrap();
    assert_eq!(
        *channel.log.lock(),
        vec![
            "set outbound_messages-7-9-1",
            "set outbound_messages-7-9-2",
            "set outbound_messages-7-9-3",
            "delete outbound_messages-7-9-2",
        ]
    );
    assert_eq!(
        ids(&backend.get_pending_outbound().await.unwrap()),
        vec![1, 3]
    );
}

/// The tracker's frontier is written BEFORE the delivered rows are removed: a
/// crash between the two then leaves a row the frontier already covers, which
/// ILM re-acknowledges and clears, never a row gone with no frontier.
#[citadel_io::tokio::test]
async fn a_commit_writes_the_frontier_before_removing_the_rows() {
    let channel = MapChannel::default();
    let backend = CitadelWorkspaceBackend::with_channel(7, channel.clone());
    backend.store_inbound(notification(4, 9)).await.unwrap();
    channel.log.lock().clear();

    backend
        .commit_inbound(
            PeerAddress::first_device(9),
            &[4],
            &[("last_delivered", b"f".to_vec())],
        )
        .await
        .unwrap();
    assert_eq!(
        *channel.log.lock(),
        vec!["set last_delivered-7", "delete inbound_messages-7-9-4"]
    );
    assert!(backend.get_pending_inbound().await.unwrap().is_empty());
}

/// When a row was queued survives the process: the TTL is measured from it.
#[citadel_io::tokio::test]
async fn a_rows_queue_time_is_stored_with_it() {
    let channel = MapChannel::default();
    let before = platform_timestamp_millis();
    CitadelWorkspaceBackend::with_channel(7, channel.clone())
        .store_outbound(message(41, 9))
        .await
        .unwrap();
    let after = platform_timestamp_millis();

    let rows = CitadelWorkspaceBackend::with_channel(7, channel)
        .get_queued(QueueKind::Outbound)
        .await
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert!((before..=after).contains(&rows[0].queued_at_ms));
}

/// Account 70's rows are not account 7's, though one prefix starts the other.
#[citadel_io::tokio::test]
async fn an_account_lists_only_its_own_rows() {
    let channel = MapChannel::default();
    let mut theirs = message(5, 9);
    theirs.source_id = PeerAddress::first_device(70);
    CitadelWorkspaceBackend::with_channel(70, channel.clone())
        .store_outbound(theirs)
        .await
        .unwrap();
    let mine = CitadelWorkspaceBackend::with_channel(7, channel);
    mine.store_outbound(message(6, 9)).await.unwrap();
    assert_eq!(ids(&mine.get_pending_outbound().await.unwrap()), vec![6]);
}

/// An older agent's one-blob queue becomes rows once; the blob is removed so a
/// row cleared afterwards does not come back from it.
#[citadel_io::tokio::test]
async fn a_legacy_queue_is_migrated_to_rows_once() {
    let channel = MapChannel::default();
    let state: State =
        HashMap::from([(9, HashMap::from([(1, message(1, 9)), (2, message(2, 9))]))]);
    channel.store.lock().insert(
        "outbound_messages-7".into(),
        stored_map::encode(&state).unwrap(),
    );
    let backend = CitadelWorkspaceBackend::with_channel(7, channel.clone());

    assert_eq!(
        ids(&backend.get_pending_outbound().await.unwrap()),
        vec![1, 2]
    );
    assert!(!channel.store.lock().contains_key("outbound_messages-7"));
    assert!(channel.store.lock().contains_key("outbound_messages-7-9-1"));

    backend
        .clear_message_outbound(PeerAddress::first_device(9), 1)
        .await
        .unwrap();
    assert_eq!(
        ids(&backend.get_pending_outbound().await.unwrap()),
        vec![2],
        "a cleared row came back from the legacy blob"
    );
}

/// One unreadable row is kept aside; it does not fail its queue.
#[citadel_io::tokio::test]
async fn an_unreadable_row_is_quarantined_and_the_rest_listed() {
    let channel = MapChannel::default();
    let backend = CitadelWorkspaceBackend::with_channel(7, channel.clone());
    backend.store_outbound(message(1, 9)).await.unwrap();
    channel
        .store
        .lock()
        .insert("outbound_messages-7-9-2".into(), b"torn".to_vec());

    assert_eq!(ids(&backend.get_pending_outbound().await.unwrap()), vec![1]);
    let kept: Vec<Vec<u8>> =
        bincode2::deserialize(&channel.store.lock()["quarantine_outbound_messages-7"]).unwrap();
    assert_eq!(kept, vec![b"torn".to_vec()]);
    assert!(!channel.store.lock().contains_key("outbound_messages-7-9-2"));
    assert_eq!(
        *channel.set_aside.lock(),
        vec![(7, QueueKind::Outbound, Some(9))]
    );
}

/// A row for another device of the account is still the account's: the sender is told who
/// the lost message was for, not which of their devices.
#[citadel_io::tokio::test]
async fn an_unreadable_row_for_a_second_device_names_its_account() {
    let channel = MapChannel::default();
    let backend = CitadelWorkspaceBackend::with_channel(7, channel.clone());
    channel
        .store
        .lock()
        .insert("outbound_messages-7-9.0a0b-4".into(), b"torn".to_vec());

    assert!(backend.get_pending_outbound().await.unwrap().is_empty());
    assert_eq!(
        *channel.set_aside.lock(),
        vec![(7, QueueKind::Outbound, Some(9))]
    );
}
