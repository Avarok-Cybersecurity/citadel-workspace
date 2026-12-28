use super::*;
use crate::kernel::p2p_kex::standing::{IdentityStanding, Standing};
use citadel_sdk::prelude::PinUpdate;
use AccountRecordKey::{DeviceStandings, PeerPins};

const ALICE: u64 = 1;
const BOB: u64 = 2;
const PEER: u64 = 9;
const BOOKS: [AccountRecordKey; 2] = [PeerPins, DeviceStandings];

/// Book `key` with an entry of each of `cids`, told apart by `mark`.
fn book(key: AccountRecordKey, cids: &[u64], mark: u8) -> Vec<u8> {
    match key {
        PeerPins => {
            let mut book = PinBook::default();
            for cid in cids {
                let pinned = PinUpdate {
                    identity_key: vec![mark; 8],
                    replaces: None,
                    revocations: None,
                };
                assert!(book.save(*cid, PEER, &pinned));
            }
            book.encode()
        }
        _ => {
            let mut book = StandingBook::default();
            for cid in cids {
                let standing = IdentityStanding::first_device([mark; 16]);
                book.set(*cid, Standing::Identity(standing));
            }
            book.encode().unwrap()
        }
    }
}

#[test]
fn only_the_accounts_named_are_in_the_book_that_is_lent() {
    for key in BOOKS {
        let alices = only(key, &book(key, &[ALICE, BOB], 1), |cid| cid == ALICE);
        assert_eq!(alices, Ok(book(key, &[ALICE], 1)));
    }
}

#[test]
fn a_browser_keeps_its_own_entry_only_of_an_account_the_copy_does_not_name() {
    for key in BOOKS {
        let (own, theirs) = (book(key, &[ALICE, BOB], 1), book(key, &[ALICE], 2));
        let named = BTreeSet::from([ALICE]);
        let result = followed(key, Some(&own), &theirs, &named).unwrap();
        assert_eq!(
            accounts(key, &result).unwrap(),
            BTreeSet::from([ALICE, BOB])
        );
        let alices = only(key, &result, |cid| cid == ALICE);
        assert_eq!(alices, Ok(theirs), "the writer's word on what it names");
        let bobs = only(key, &result, |cid| cid == BOB);
        assert_eq!(bobs, Ok(book(key, &[BOB], 1)));

        let gone = followed(
            key,
            Some(&own),
            &book(key, &[], 2),
            &BTreeSet::from([ALICE, BOB]),
        );
        assert_eq!(gone, Ok(book(key, &[], 2)), "named with no entry has none");
    }
}

#[test]
fn a_browser_whose_own_book_does_not_read_takes_the_copy_as_it_is() {
    for key in BOOKS {
        let theirs = book(key, &[ALICE], 2);
        let result = followed(key, Some(b"no book"), &theirs, &BTreeSet::from([ALICE]));
        assert_eq!(result, Ok(theirs));
    }
}
