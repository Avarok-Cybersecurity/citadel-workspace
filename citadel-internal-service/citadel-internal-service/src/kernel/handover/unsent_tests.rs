//! Which of the messages queued here are put back beside those of the record that was taken.

use super::*;
use citadel_internal_service_connector::messenger::PeerAddress;
use citadel_internal_service_types::{
    InternalServicePayload, InternalServiceRequest, SecurityLevel,
};
use citadel_user::device_cert::FIRST_DEVICE;
use uuid::Uuid;

pub(super) const ALICE: u64 = 7;
const BOB: u64 = 8;

pub(in crate::kernel::handover) fn said(id: u64, what: &[u8]) -> (String, Vec<u8>) {
    let (from, to) = (
        PeerAddress::new(ALICE, FIRST_DEVICE),
        PeerAddress::new(BOB, FIRST_DEVICE),
    );
    let contents = InternalServicePayload::Request(InternalServiceRequest::Message {
        request_id: Uuid::nil(),
        message: what.to_vec(),
        cid: ALICE,
        peer_cid: Some(BOB),
        security_level: SecurityLevel::Standard,
    });
    let row = Queued {
        message: WrappedMessage::construct_from_parts(from, to, id, contents),
        queued_at_ms: 1,
    };
    let key = row_key(QueueKind::Outbound, ALICE, to, id);
    (key, queue_row::encode(&row).unwrap())
}

pub(in crate::kernel::handover) fn what(row: &[u8]) -> (u64, Vec<u8>) {
    let message = queue_row::decode(row).unwrap().message;
    match message.contents() {
        InternalServicePayload::Request(InternalServiceRequest::Message {
            message: text, ..
        }) => (message.message_id(), text.clone()),
        other => panic!("not a message: {other:?}"),
    }
}

#[test]
fn what_the_record_lacks_is_kept_and_what_it_has_is_not_doubled() {
    let here = vec![said(1, b"known"), said(2, b"never copied")];
    let record = Rows::from([said(1, b"known")]);
    assert_eq!(
        lacking(ALICE, here, &record),
        vec![said(2, b"never copied")]
    );
}

#[test]
fn two_messages_under_one_id_are_both_kept_and_in_order() {
    let here = after(
        ALICE,
        Vec::new(),
        Rows::from([said(5, b"later"), said(4, b"sooner")]),
    );
    let record = Rows::from([said(4, b"theirs"), said(5, b"theirs too"), said(9, b"last")]);
    let kept: Vec<_> = lacking(ALICE, here, &record);
    for (key, row) in &kept {
        assert!(!record.contains_key(key), "it would replace the record's");
        let (id, _) = what(row);
        assert_eq!(*key, said(id, b"").0, "stored under the id it carries");
    }
    let said: Vec<_> = kept.iter().map(|(_, row)| what(row)).collect();
    assert_eq!(
        said,
        vec![(10, b"sooner".to_vec()), (11, b"later".to_vec())]
    );
}

#[test]
fn a_message_queued_after_one_that_moves_does_not_overtake_it() {
    let here = vec![said(4, b"sooner"), said(5, b"later")];
    let record = Rows::from([said(4, b"theirs")]);
    let kept = lacking(ALICE, here, &record);
    assert_eq!(kept, vec![said(6, b"sooner"), said(7, b"later")]);
}
