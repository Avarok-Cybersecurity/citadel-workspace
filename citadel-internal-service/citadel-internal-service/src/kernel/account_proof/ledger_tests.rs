use super::super::statement;
use super::*;
use citadel_sdk::prelude::AccountSigningKey;
use std::collections::BTreeSet;

const A: u64 = 7;
const B: u64 = 8;
const NOW: u64 = 1_000_000;

fn key(seed: u8) -> AccountSigningKey {
    AccountSigningKey::from_seed([seed; 32])
}

fn known() -> HashMap<u64, Vec<u8>> {
    HashMap::from([(A, key(1).public_key()), (B, key(2).public_key())])
}

fn signed(by: u8, over: &AccountProofChallenge, cid: u64) -> AccountCopySignature {
    AccountCopySignature {
        cid,
        signature: statement::sign(&key(by), over, cid).unwrap(),
    }
}

fn one() -> (Arc<AccountProofs>, Uuid, ProofEntry) {
    let (proofs, connection) = (Arc::new(AccountProofs::default()), Uuid::new_v4());
    let entry = proofs.admit(connection);
    (proofs, connection, entry)
}

#[test]
fn a_signature_shows_one_account_and_opens_only_what_a_copy_holds() {
    let (proofs, me, _entry) = one();
    let asked = proofs.ask(me, NOW).unwrap();
    let spent = proofs.spend(me, NOW).unwrap();
    assert_eq!(spent, asked);
    proofs.check(
        &spent,
        &[signed(1, &asked, A), signed(1, &asked, B)],
        &known(),
        &proofs.showing(),
    );
    assert!(proofs.may(me, A, Level::HasCopy));
    assert!(!proofs.may(me, A, Level::SignedIn));
    assert_eq!(proofs.accounts(me), [A], "A's key says nothing of B");
}

#[test]
fn a_signature_is_good_for_its_own_connection_number_run_and_account() {
    let (proofs, me, _entry) = one();
    let asked = proofs.ask(me, NOW).unwrap();
    let other = |change: fn(&mut AccountProofChallenge)| {
        let mut other = asked.clone();
        change(&mut other);
        signed(1, &other, A)
    };
    let mut another_accounts = signed(1, &asked, B);
    another_accounts.cid = A;
    let shown = [
        other(|asked| asked.connection = Uuid::new_v4()),
        other(|asked| asked.number[0] ^= 1),
        other(|asked| asked.run[0] ^= 1),
        another_accounts,
    ];
    for one in shown {
        proofs.check(&asked, &[one], &known(), &proofs.showing());
        assert!(proofs.accounts(me).is_empty());
    }
    proofs.check(&asked, &[signed(1, &asked, A)], &known(), &proofs.showing());
    assert_eq!(proofs.accounts(me), [A]);
}

#[test]
fn only_a_challenge_of_the_agents_shape_is_signed() {
    let (proofs, me, _entry) = one();
    let asked = proofs.ask(me, NOW).unwrap();
    for change in [0, 31, 33] {
        let mut odd = asked.clone();
        odd.number = vec![1; change];
        assert!(statement::sign(&key(1), &odd, A).is_none());
    }
}

#[test]
fn a_number_is_good_once_for_a_minute_and_a_new_one_takes_its_place() {
    let (proofs, me, _entry) = one();
    assert!(proofs.spend(me, NOW).is_err(), "none was asked for");
    let first = proofs.ask(me, NOW).unwrap();
    let second = proofs.ask(me, NOW).unwrap();
    assert_ne!(first.number, second.number);
    assert_eq!(proofs.spend(me, NOW + NUMBER_LASTS_MS), Ok(second));
    assert!(proofs.spend(me, NOW).is_err(), "spent");
    let _late = proofs.ask(me, NOW).unwrap();
    assert!(proofs.spend(me, NOW + NUMBER_LASTS_MS + 1).is_err());
}

#[test]
fn wrong_signatures_run_out_and_an_account_not_here_is_no_wrong_one() {
    let (proofs, me, _entry) = one();
    for _ in 0..WRONG_ANSWERS {
        let asked = proofs.ask(me, NOW).unwrap();
        proofs.check(
            &asked,
            &[signed(9, &asked, 99)],
            &known(),
            &proofs.showing(),
        );
    }
    for _ in 0..WRONG_ANSWERS {
        let asked = proofs.ask(me, NOW).unwrap();
        proofs.check(&asked, &[signed(9, &asked, A)], &known(), &proofs.showing());
    }
    assert!(proofs.ask(me, NOW).is_err());
}

#[test]
fn what_a_connection_showed_is_its_own_and_goes_with_it() {
    let (proofs, me, entry) = one();
    let other = Uuid::new_v4();
    let _other_entry = proofs.admit(other);
    proofs.earned(me, A, Earned::Secret);
    proofs.identity_opened(me);
    assert!(!proofs.may(other, A, Level::HasCopy));
    assert!(!proofs.opened_the_identity(other));
    drop(entry);
    assert!(!proofs.may(me, A, Level::HasCopy));
    proofs.earned(me, A, Earned::Secret);
    assert!(proofs.accounts(me).is_empty(), "a closed one earns nothing");
}

#[test]
fn a_signature_after_a_password_takes_nothing_away() {
    let (proofs, me, _entry) = one();
    proofs.earned(me, A, Earned::Secret);
    proofs.earned(me, A, Earned::Copy);
    assert!(proofs.may(me, A, Level::SignedIn));
    proofs.earned(me, B, Earned::Token);
    assert!(proofs.may(me, B, Level::SignedIn));
}

#[test]
fn an_account_that_was_signed_out_is_shown_again() {
    let (proofs, me, _entry) = one();
    proofs.earned(me, A, Earned::Secret);
    proofs.earned(me, B, Earned::Copy);
    proofs.forget(A);
    assert_eq!(proofs.accounts(me), [B]);
}

#[test]
fn locking_the_identity_locks_it_everywhere() {
    let (proofs, me, _entry) = one();
    proofs.identity_opened(me);
    proofs.identity_locked();
    assert!(!proofs.opened_the_identity(me));
}

/// Told with each copy, so that the browser knows its own under that number is another.
#[test]
fn a_signature_with_another_key_says_that_the_accounts_differ() {
    let (proofs, me, _entry) = one();
    let shows = |by: u8, cid: u64| {
        let asked = proofs.ask(me, NOW).unwrap();
        let signed = [signed(by, &asked, cid)];
        proofs.check(&asked, &signed, &known(), &proofs.showing());
        proofs.others(me)
    };
    assert_eq!(shows(2, 99), BTreeSet::new(), "not here at all");
    assert_eq!(shows(2, A), BTreeSet::from([A]));
    assert_eq!(shows(1, A), BTreeSet::new());
    let _again = shows(2, A);
    proofs.forget(A);
    assert_eq!(proofs.others(me), BTreeSet::new());
}

#[test]
fn a_record_left_out_says_it_too_unless_the_key_was_shown() {
    let (proofs, me, _entry) = one();
    proofs.showing().earned(me, B, Earned::Copy);
    proofs.gave_others(me, &BTreeSet::from([A, B]));
    assert_eq!(proofs.others(me), BTreeSet::from([A]));
    assert_eq!(proofs.others(Uuid::new_v4()), BTreeSet::new());
}
