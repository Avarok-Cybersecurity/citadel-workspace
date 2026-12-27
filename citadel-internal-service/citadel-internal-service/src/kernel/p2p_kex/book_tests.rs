use super::*;
use citadel_identity::Identity;

const ALICE: u64 = 1;
const BOB: u64 = 2;

fn key(seed: u8) -> Vec<u8> {
    Identity::from_seed(&[seed; 32]).pk().to_vec()
}

fn update(identity: Vec<u8>, replaces: Option<Vec<u8>>, list: Option<RevocationList>) -> PinUpdate {
    PinUpdate {
        identity_key: identity,
        replaces,
        revocations: list,
    }
}

fn first(identity: Vec<u8>) -> PinUpdate {
    update(identity, None, None)
}

#[test]
fn a_peer_is_pinned_once_and_a_later_key_only_waits() {
    let mut book = PinBook::default();
    assert!(book.save(ALICE, BOB, &first(key(1))));
    assert!(
        !book.save(ALICE, BOB, &first(key(2))),
        "a pin is never replaced unasked"
    );
    assert!(book.record_change(ALICE, BOB, &key(2)));
    assert!(
        !book.record_change(ALICE, BOB, &key(2)),
        "the same waiting key is told once"
    );
    let pin = book.pin(ALICE, BOB).unwrap();
    assert_eq!(
        (pin.key.clone(), pin.pending.clone()),
        (key(1), Some(key(2)))
    );
    assert!(book.pin(BOB, ALICE).is_none(), "pins are per account");
}

#[test]
fn only_the_key_the_person_was_shown_is_accepted() {
    let mut book = PinBook::default();
    book.save(ALICE, BOB, &first(key(1)));
    assert_eq!(
        book.accept(ALICE, BOB, "x"),
        Err(NotAccepted::NothingPending)
    );
    book.record_change(ALICE, BOB, &key(2));
    let shown = grouped_fingerprint_of(&key(2)).unwrap();
    let other = grouped_fingerprint_of(&key(3)).unwrap();
    assert!(matches!(
        book.accept(ALICE, BOB, &other),
        Err(NotAccepted::OtherKey { .. })
    ));
    assert_eq!(
        book.pin(ALICE, BOB).unwrap().key,
        key(1),
        "a refused accept pins nothing"
    );
    assert_eq!(book.accept(ALICE, BOB, &shown.replace('-', "")), Ok(key(2)));
    let pin = book.pin(ALICE, BOB).unwrap();
    assert_eq!((pin.key.clone(), pin.pending.clone()), (key(2), None));
}

#[test]
fn the_book_survives_its_encoding_and_a_damaged_one_is_refused() {
    let mut book = PinBook::default();
    book.save(ALICE, BOB, &first(key(1)));
    book.record_change(ALICE, BOB, &key(2));
    book.save(BOB, ALICE, &first(key(3)));
    assert_eq!(PinBook::decode(&book.encode()), Ok(book));
    assert!(PinBook::decode(b"[{\"local_cid\":1}]").is_err());
    assert!(PinBook::decode(b"not json").is_err());
}

fn list(epoch: u64) -> RevocationList {
    let identity = citadel_sdk::prelude::AccountSigningKey::from_seed([1; 32]);
    RevocationList::issue(&identity, epoch, vec![[7; 16]]).unwrap()
}

/// Control: drop the `replaces` branch in `PinBook::save` → the pin stays on the device key.
#[test]
fn a_pin_moves_only_from_the_device_key_it_replaces() {
    let mut book = PinBook::default();
    book.save(ALICE, BOB, &first(key(5)));
    book.record_change(ALICE, BOB, &key(9));
    assert!(
        !book.save(ALICE, BOB, &update(key(1), Some(key(6)), None)),
        "another device's key moves nothing"
    );
    assert!(book.save(ALICE, BOB, &update(key(1), Some(key(5)), None)));
    let pin = book.pin(ALICE, BOB).unwrap();
    assert_eq!((pin.key.clone(), pin.pending.clone()), (key(1), None));
}

#[test]
fn a_pin_keeps_the_freshest_list_and_it_survives_the_encoding() {
    let mut book = PinBook::default();
    book.save(ALICE, BOB, &first(key(1)));
    assert!(book.save(ALICE, BOB, &update(key(1), None, Some(list(2)))));
    assert!(
        !book.save(ALICE, BOB, &update(key(1), None, Some(list(1)))),
        "an older list is not kept"
    );
    assert_eq!(book.pin(ALICE, BOB).unwrap().revocations, Some(list(2)));
    assert!(
        !book.save(ALICE, BOB, &update(key(3), None, Some(list(9)))),
        "another identity's list is not kept"
    );
    assert_eq!(PinBook::decode(&book.encode()), Ok(book));
}

#[test]
fn a_book_from_before_revocation_lists_still_loads() {
    let old = br#"[{"local_cid":1,"peer_cid":2,"key":"AQID","pending":null}]"#;
    let book = PinBook::decode(old).unwrap();
    assert_eq!(book.pin(1, 2).unwrap().revocations, None);
}

#[test]
fn another_agents_peer_keys_are_added_and_never_take_the_place_of_a_pin() {
    let (cara, dan) = (3, 4);
    let mut own = PinBook::default();
    own.save(ALICE, BOB, &first(key(1)));
    let mut theirs = PinBook::default();
    theirs.save(ALICE, BOB, &first(key(2)));
    theirs.save(ALICE, cara, &first(key(3)));
    theirs.save(dan, BOB, &first(key(4)));
    own.add_of(theirs, &BTreeSet::from([ALICE]));
    let bob = own.pin(ALICE, BOB).unwrap();
    assert_eq!(
        (&bob.key, &bob.pending),
        (&key(1), &Some(key(2))),
        "the person is asked"
    );
    assert_eq!(own.pin(ALICE, cara).unwrap().key, key(3));
    assert!(
        own.pin(dan, BOB).is_none(),
        "of an account that is not taken"
    );
}

#[test]
fn an_account_that_is_gone_takes_its_own_pins_and_no_others() {
    let mut book = PinBook::default();
    assert!(book.save(ALICE, BOB, &first(key(1))));
    assert!(book.save(BOB, ALICE, &first(key(2))));
    book.forget(ALICE);
    assert_eq!(book.accounts(), BTreeSet::from([BOB]));
}
