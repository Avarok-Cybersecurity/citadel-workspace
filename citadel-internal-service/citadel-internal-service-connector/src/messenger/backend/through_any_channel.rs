//! The storage logic is the same whatever carries its requests.
//!
//! The agent hosts ILM with its own channel, answering LocalDB requests
//! in-process. The keys and encodings are pinned here through a channel that
//! is a plain map -- the shape of the agent's store, with no socket.

use super::map_channel::MapChannel;
use super::*;

/// What ILM queues outbound: a `Message` request from session 7.
pub(super) fn message(id: u64, to: u64) -> WrappedMessage {
    WrappedMessage {
        source_id: PeerAddress::first_device(7),
        destination_id: PeerAddress::first_device(to),
        message_id: id,
        contents: citadel_internal_service_types::InternalServicePayload::Request(
            InternalServiceRequest::Message {
                request_id: Uuid::nil(),
                message: vec![id as u8],
                cid: 7,
                peer_cid: Some(to),
                security_level: Default::default(),
            },
        ),
    }
}

/// What ILM queues inbound: a `MessageNotification` for session 7.
pub(super) fn notification(id: u64, from: u64) -> WrappedMessage {
    WrappedMessage {
        source_id: PeerAddress::first_device(from),
        destination_id: PeerAddress::first_device(7),
        message_id: id,
        contents: citadel_internal_service_types::InternalServicePayload::Response(
            InternalServiceResponse::MessageNotification(
                citadel_internal_service_types::MessageNotification {
                    message: vec![id as u8],
                    cid: 7,
                    peer_cid: from,
                    request_id: None,
                },
            ),
        ),
    }
}

/// Values keep the agent's existing keys, `{name}-{cid}`, so state persisted
/// earlier is adopted; each queued message is its own row,
/// `{queue}-{cid}-{peer}-{id}`.
#[citadel_io::tokio::test]
async fn values_and_rows_live_under_the_accounts_keys() {
    let channel = MapChannel::default();
    let backend = CitadelWorkspaceBackend::with_channel(7, channel.clone());

    backend.store_value("last_sent", b"frontier").await.unwrap();
    backend.store_outbound(message(41, 9)).await.unwrap();
    backend.store_inbound(notification(42, 9)).await.unwrap();

    let mut keys: Vec<String> = channel.store.lock().keys().cloned().collect();
    keys.sort();
    assert_eq!(
        keys,
        vec![
            "inbound_messages-7-9-42",
            "last_sent-7",
            "outbound_messages-7-9-41"
        ]
    );
}

/// Written through one backend, read through another over the same store:
/// the hand-over from a browser's ILM to the agent's.
#[citadel_io::tokio::test]
async fn state_written_by_one_backend_is_read_by_another() {
    let channel = MapChannel::default();
    let writer = CitadelWorkspaceBackend::with_channel(7, channel.clone());
    writer.store_value("next_unique_id", b"\x05").await.unwrap();
    writer.store_outbound(message(41, 9)).await.unwrap();
    writer
        .store_values_batched(&[("last_acked", b"a".to_vec())])
        .await
        .unwrap();

    let reader = CitadelWorkspaceBackend::with_channel(7, channel);
    assert_eq!(
        reader.load_value("next_unique_id").await.unwrap(),
        Some(b"\x05".to_vec())
    );
    let pending = reader.get_pending_outbound().await.unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].message_id, 41);
    assert_eq!(
        reader
            .load_values_batched(&["last_acked", "never_written"])
            .await
            .unwrap(),
        vec![Some(b"a".to_vec()), None]
    );
}

/// The word another agent leaves among the account's values is the one ILM looks for.
#[citadel_io::tokio::test]
async fn the_word_that_a_store_is_behind_is_read_by_its_ilm() {
    let backend = CitadelWorkspaceBackend::with_channel(7, MapChannel::default());
    let word = intersession_layer_messaging::STORE_IS_BEHIND;
    backend.store_value(word, b"1").await.unwrap();
    let store = backend.channel.store.lock();
    assert!(store.contains_key(&store_is_behind_key(7)), "{store:?}");
}

/// Another account's keys are never touched.
#[citadel_io::tokio::test]
async fn two_accounts_do_not_share_a_key() {
    let channel = MapChannel::default();
    CitadelWorkspaceBackend::with_channel(7, channel.clone())
        .store_value("last_sent", b"seven")
        .await
        .unwrap();
    let other = CitadelWorkspaceBackend::with_channel(8, channel);
    assert_eq!(other.load_value("last_sent").await.unwrap(), None);
}

/// A legacy queue blob the agent cannot read (here, bytes with no ILMQ
/// envelope) does not fail the queue: the bytes are kept under the quarantine
/// key, the blob is removed, and the queue holds only the new message.
#[citadel_io::tokio::test]
async fn an_unreadable_queue_is_quarantined_and_the_send_goes_through() {
    const OLD: &[u8] = b"not an ILMQ queue";
    let channel = MapChannel::default();
    channel
        .store
        .lock()
        .insert("outbound_messages-5".into(), OLD.to_vec());
    let backend = CitadelWorkspaceBackend::with_channel(5, channel.clone());

    let mut sent = message(41, 9);
    sent.source_id = PeerAddress::first_device(5);
    if let citadel_internal_service_types::InternalServicePayload::Request(
        InternalServiceRequest::Message { cid, .. },
    ) = &mut sent.contents
    {
        *cid = 5;
    }
    backend.store_outbound(sent).await.unwrap();

    let pending = backend.get_pending_outbound().await.unwrap();
    assert_eq!(
        pending.iter().map(|m| m.message_id).collect::<Vec<_>>(),
        vec![41]
    );
    let kept: Vec<Vec<u8>> =
        bincode2::deserialize(&channel.store.lock()["quarantine_outbound_messages-5"]).unwrap();
    assert_eq!(kept, vec![OLD.to_vec()]);
    assert!(!channel.store.lock().contains_key("outbound_messages-5"));
}
