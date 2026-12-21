//! What a superseded record still had to send, counted against what this agent holds.

use super::*;
use citadel_internal_service_connector::messenger::queue_row::{self, row_key};
use citadel_internal_service_connector::messenger::{PeerAddress, WrappedMessage};
use citadel_internal_service_types::{
    InternalServicePayload, InternalServiceRequest, SecurityLevel,
};
use citadel_sdk::prelude::StackedRatchet;
use citadel_user::auth::{DeclaredAuthenticationMode, PqAuthSide};
use citadel_user::device_cert::FIRST_DEVICE;
use citadel_user::prelude::ConnectionInfo;
use intersession_layer_messaging::{MessageMetadata, Queued};
use uuid::Uuid;

const ALICE: u64 = 7;
const BOB: u64 = 8;

/// A row queued for Bob under `id`, saying `what`, queued at `at`.
fn said(id: u64, what: &[u8], at: u64) -> Row {
    let to = PeerAddress::new(BOB, FIRST_DEVICE);
    let contents = InternalServicePayload::Request(InternalServiceRequest::Message {
        request_id: Uuid::nil(),
        message: what.to_vec(),
        cid: ALICE,
        peer_cid: Some(BOB),
        security_level: SecurityLevel::Standard,
    });
    let from = PeerAddress::new(ALICE, FIRST_DEVICE);
    let row = Queued {
        message: WrappedMessage::construct_from_parts(from, to, id, contents),
        queued_at_ms: at,
    };
    (
        row_key(QueueKind::Outbound, ALICE, to, id),
        queue_row::encode(&row).unwrap(),
    )
}

fn texts(rows: &[Row]) -> Vec<Vec<u8>> {
    let text = |row: &Vec<u8>| match queue_row::decode(row).unwrap().message.contents() {
        InternalServicePayload::Request(InternalServiceRequest::Message { message, .. }) => {
            message.clone()
        }
        other => panic!("not a message: {other:?}"),
    };
    rows.iter().map(|(_, row)| text(row)).collect()
}

#[test]
fn two_alike_queued_there_are_two_here() {
    let theirs = Rows::from([said(1, b"ok", 5), said(2, b"ok", 5)]);
    let added = missing(ALICE, theirs, &Rows::new());
    assert_eq!(texts(&added), [b"ok".to_vec(), b"ok".to_vec()]);
}

/// Two alike, one of them already here: the other is added, not both and not neither.
/// Control: drop `*count -= 1` in `missing` (a plain "is it held" test) -> the second "ok" is lost.
#[test]
fn of_two_alike_there_one_held_here_the_other_is_added() {
    let theirs = Rows::from([said(1, b"ok", 5), said(2, b"ok", 5)]);
    let here = Rows::from([said(7, b"ok", 5)]);
    assert_eq!(texts(&missing(ALICE, theirs, &here)), [b"ok".to_vec()]);
}

/// Control: drop the `held` subtraction in `missing` -> "both" is queued twice.
#[test]
fn one_both_hold_is_not_doubled_even_under_another_id() {
    let theirs = Rows::from([said(1, b"both", 3), said(2, b"never sent", 4)]);
    let here = Rows::from([said(9, b"both", 3)]);
    assert_eq!(
        texts(&missing(ALICE, theirs, &here)),
        [b"never sent".to_vec()]
    );
}

#[test]
fn of_two_alike_the_one_this_agent_lacks_is_added() {
    let theirs = Rows::from([said(1, b"ok", 5), said(2, b"ok", 6)]);
    let here = Rows::from([said(4, b"ok", 5)]);
    let added = missing(ALICE, theirs, &here);
    assert_eq!(added, vec![said(2, b"ok", 6)]);
}

#[test]
fn what_is_added_keeps_its_order_and_takes_an_id_above_one_held() {
    let theirs = Rows::from([said(2, b"second", 2), said(1, b"first", 1)]);
    let here = Rows::from([said(1, b"mine", 9)]);
    let added = lacking(ALICE, missing(ALICE, theirs, &here), &here);
    assert_eq!(texts(&added), [b"first".to_vec(), b"second".to_vec()]);
    let ids: Vec<u64> = added.iter().filter_map(|(_, row)| id_of(row)).collect();
    assert!(
        ids.iter().all(|id| *id > 1),
        "an added message overtook or replaced one held: {ids:?}"
    );
}

/// The queue a record carries is read without taking it; another account's rows are not its own.
#[tokio::test]
async fn the_outbound_queue_is_read_from_the_record() {
    let account =
        ClientNetworkAccount::<StackedRatchet, StackedRatchet>::new_from_network_personal(
            ALICE,
            None,
            DeclaredAuthenticationMode::PostQuantum {
                username: "alice".into(),
                full_name: "alice".into(),
                side: PqAuthSide::Client,
            },
            ConnectionInfo {
                addr: "127.0.0.1:1".parse().unwrap(),
            },
        )
        .await
        .unwrap();
    let (key, row) = said(1, b"never sent", 1);
    let values = Rows::from([(key.clone(), row.clone()), ("counter".into(), vec![1])]);
    let _none = account
        .write()
        .byte_map
        .insert(NO_PEER, HashMap::from([(VALUES.into(), values)]));
    let record = account.generate_proper_bytes().unwrap();
    let rows = outbound_rows::<StackedRatchet>(ALICE, record.clone()).unwrap();
    assert_eq!(rows, Rows::from([(key, row)]));
    assert!(outbound_rows::<StackedRatchet>(BOB, record).is_err());
}
