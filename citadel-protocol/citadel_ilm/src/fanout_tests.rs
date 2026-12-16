use super::*;
use crate::delivery::DeviceDirectory;
use crate::delivery::{EveryDevice, FirstDevice};
use crate::testing::{Address, DeviceMessage, Roster};
use crate::MessageMetadata;

const ALICE: Address = Address { cid: 1, device: 0 };
const ALICE_LAPTOP: Address = Address { cid: 1, device: 1 };
const PHONE: Address = Address { cid: 2, device: 0 };
const LAPTOP: Address = Address { cid: 2, device: 1 };
const TABLET: Address = Address { cid: 2, device: 2 };

fn message() -> DeviceMessage {
    DeviceMessage::construct_from_parts(ALICE, Address::default(), 0, vec![7])
}

fn book_to(targets: &[(Address, u64)]) -> FanoutBook<DeviceMessage> {
    let mut book = FanoutBook::default();
    book.open(2, message(), targets.to_vec());
    book
}

#[test]
fn the_first_device_delivers_and_the_last_settles() {
    let mut book = book_to(&[(PHONE, 5), (LAPTOP, 9), (ALICE_LAPTOP, 3)]);
    assert!(book.to_report(&FirstDevice).is_empty());
    assert!(book.acknowledge(LAPTOP, &[9]).is_empty());
    assert_eq!(book.to_report(&FirstDevice).len(), 1);
    assert!(book.to_report(&EveryDevice).is_empty());
    book.reported(0);
    assert!(book.to_report(&FirstDevice).is_empty(), "reported twice");
    book.acknowledge(PHONE, &[5]);
    assert!(
        !book.drop_settled(),
        "settled with the sender's own copy still queued"
    );
    book.acknowledge(ALICE_LAPTOP, &[3]);
    assert!(book.drop_settled());
    assert!(book.records.is_empty());
}

#[test]
fn an_own_device_never_delivers() {
    let mut book = book_to(&[(PHONE, 5), (ALICE_LAPTOP, 3)]);
    book.acknowledge(ALICE_LAPTOP, &[3]);
    assert!(book.to_report(&FirstDevice).is_empty());
}

#[test]
fn an_ack_no_record_holds_is_handed_back() {
    let mut book = book_to(&[(PHONE, 5)]);
    assert_eq!(book.acknowledge(PHONE, &[4, 5]), vec![4]);
}

#[test]
fn a_joining_device_is_planned_for_and_a_removed_one_withdrawn() {
    let book = book_to(&[(PHONE, 5), (LAPTOP, 9)]);
    let roster = Roster::of(&[ALICE, PHONE, TABLET]);
    let plan = book.plan(|a| roster.devices_of(a), ALICE);
    assert_eq!(
        plan,
        vec![
            Change::Leave {
                serial: 0,
                device: LAPTOP,
                id: 9
            },
            Change::Join {
                serial: 0,
                device: TABLET
            },
        ]
    );
}

#[test]
fn an_unknown_roster_changes_nothing_and_the_sender_is_not_its_own_target() {
    let book = book_to(&[(PHONE, 5)]);
    assert!(book.plan(|_| None, ALICE).is_empty());
    let roster = Roster::of(&[ALICE, PHONE]);
    assert!(book.plan(|a| roster.devices_of(a), ALICE).is_empty());
}

#[test]
fn the_senders_other_devices_get_a_copy() {
    let book = book_to(&[(PHONE, 5)]);
    let roster = Roster::of(&[ALICE, ALICE_LAPTOP, PHONE]);
    assert_eq!(
        book.plan(|a| roster.devices_of(a), ALICE),
        vec![Change::Join {
            serial: 0,
            device: ALICE_LAPTOP
        }]
    );
}

#[test]
fn a_renumbered_copy_is_still_recognised() {
    let mut book = book_to(&[(PHONE, 5)]);
    book.renumbered(PHONE, 5, 60);
    assert!(book.acknowledge(PHONE, &[60]).is_empty());
    assert_eq!(book.to_report(&FirstDevice).len(), 1);
}

#[test]
fn a_message_with_no_recipient_device_yet_waits() {
    let mut book = book_to(&[]);
    book.reported(0);
    assert!(!book.drop_settled());
}
