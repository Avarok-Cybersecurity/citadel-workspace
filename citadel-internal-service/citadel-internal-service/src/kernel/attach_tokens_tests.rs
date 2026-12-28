use super::*;

#[test]
fn a_minted_token_is_admitted() {
    let mut tokens = AttachTokens::default();
    let token = tokens.mint(true).expect("randomness");
    assert_eq!(token.len(), TOKEN_BYTES);
    assert_eq!(tokens.admits(&token), Some(true));
}

#[test]
fn a_token_this_session_never_issued_is_refused() {
    let mut tokens = AttachTokens::default();
    let token = tokens.mint(true).expect("randomness");
    let mut forged = token.clone();
    forged[0] ^= 1;
    assert_eq!(tokens.admits(&forged), None);
    assert_eq!(
        AttachTokens::default().admits(&token),
        None,
        "another session's token"
    );
}

#[test]
fn a_token_of_a_window_that_never_signed_in_is_no_sign_in() {
    let mut tokens = AttachTokens::default();
    let claimed = tokens.hold(false).expect("randomness");
    let signed_in = tokens.hold(true).expect("randomness");
    assert_eq!(tokens.admits(&claimed), Some(false));
    assert_eq!(tokens.admits(&signed_in), Some(true));
}

#[test]
fn an_empty_presentation_is_refused() {
    let mut tokens = AttachTokens::default();
    tokens.mint(true);
    assert_eq!(tokens.admits(&[]), None);
}

#[test]
fn two_tokens_differ() {
    let mut tokens = AttachTokens::default();
    assert_ne!(tokens.mint(true), tokens.mint(true));
}

#[test]
fn the_oldest_token_is_evicted_past_the_cap() {
    let mut tokens = AttachTokens::default();
    let first = tokens.mint(true).expect("randomness");
    for _ in 0..MAX_TOKENS {
        tokens.mint(true);
    }
    assert_eq!(tokens.admits(&first), None);
    assert_eq!(tokens.issued.len(), MAX_TOKENS);
}

#[test]
fn a_session_is_held_once_the_token_given_for_it_is_presented() {
    let mut tokens = AttachTokens::default();
    let joined = tokens.mint(true).expect("randomness");
    let holding = tokens.hold(true).expect("randomness");
    assert!(!tokens.is_held(), "a token nobody presented holds nothing");
    assert_eq!(tokens.present(&joined), Some(true));
    assert!(!tokens.is_held(), "a token given for a join holds nothing");
    assert_eq!(tokens.present(&[7; TOKEN_BYTES]), None);
    assert!(!tokens.is_held());
    assert_eq!(tokens.present(&holding), Some(true));
    assert!(tokens.is_held());
}

#[test]
fn no_token_is_kept_only_its_hash() {
    let mut tokens = AttachTokens::default();
    let token = tokens.hold(true).expect("randomness");
    assert_eq!(tokens.held_hashes(), None, "not held: nothing to keep");
    tokens.present(&token);
    let kept = tokens.held_hashes().expect("held");
    assert_eq!(kept, vec![hash(&token)]);
    assert!(tokens.issued.iter().all(|issued| issued.hash != token));
}

#[test]
fn a_session_kept_held_is_held_and_its_tokens_join_without_being_a_sign_in() {
    let mut before = AttachTokens::default();
    let (first, second) = (before.hold(true).unwrap(), before.mint(true).unwrap());
    before.present(&first);

    let mut after = AttachTokens::kept_held(before.held_hashes());
    assert!(
        after.is_held(),
        "held from the moment it is signed in again"
    );
    assert_eq!(after.present(&first), Some(false));
    assert_eq!(after.present(&second), Some(false));
    assert_eq!(after.present(&[7; TOKEN_BYTES]), None);
    // Nothing kept, or nothing a hash: not held, and no token.
    for nothing in [None, Some(vec![]), Some(vec![vec![1, 2, 3]])] {
        let none = AttachTokens::kept_held(nothing);
        assert!(!none.is_held());
        assert_eq!(none.admits(&first), None);
    }
}
