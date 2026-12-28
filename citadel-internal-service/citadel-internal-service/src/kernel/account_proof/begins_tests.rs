use super::super::ledger::Level;
use super::*;

const A: u64 = 7;
const B: u64 = 8;

#[test]
fn one_account_begins_under_a_number_at_a_time() {
    let proofs = Arc::new(AccountProofs::default());
    let first = proofs.begin(BTreeSet::from([A])).unwrap();
    assert!(proofs.begin(BTreeSet::from([A, B])).is_err());
    let _other = proofs.begin(BTreeSet::from([B])).unwrap();
    drop(first);
    assert!(proofs.begin(BTreeSet::from([A])).is_ok());
}

#[test]
fn a_request_shows_no_account_that_was_removed_while_it_was_under_way() {
    let (proofs, me) = (Arc::new(AccountProofs::default()), Uuid::new_v4());
    let _entry = proofs.admit(me);
    let early = proofs.showing();
    early.earned(me, B, Earned::Secret);
    proofs.account_removed(A);
    early.earned(me, A, Earned::Secret);
    assert!(early.was_removed(A) && !early.was_removed(B));
    assert_eq!(proofs.accounts(me), [B]);
    proofs.showing().earned(me, A, Earned::Secret);
    assert!(proofs.may(me, A, Level::SignedIn), "it began again");
}

#[test]
fn the_advice_names_what_keeps_everything_first() {
    let paired = Way::Paired(Uuid::nil());
    let first = [(Way::Named, "Sign in to it"), (paired, "Reload the page")];
    for (way, first) in first {
        let text = held_here("ana", way);
        let at = |words: &str| text.find(words).unwrap_or_else(|| panic!("{text}"));
        let order = ["named ana", first, "remove the account", "deletes"].map(at);
        assert!(order.is_sorted(), "{text}");
        assert!(at("ign in to") < order[2], "{text}");
        assert!(!text.contains("already holds an account"), "{text}");
    }
}
