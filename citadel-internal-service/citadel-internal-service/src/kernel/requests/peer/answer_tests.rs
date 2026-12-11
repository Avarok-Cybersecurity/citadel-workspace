//! The accept that recovers a connection only this side still lists.
//!
//! A peer whose link died without this side hearing of it redials; its offer reaches the agent
//! while the session still lists it. Answering that with "already connected" sent nothing, so
//! the peer's dial waited out the SDK's timeout and tried again, for as long as the stale entry
//! lived. No integration test reaches this state (removing the rule below fails none of them),
//! so the rule is pinned here.

use super::answered_by_listed_link;

#[test]
fn an_offer_from_a_listed_peer_is_accepted() {
    assert!(!answered_by_listed_link(true, true, true));
}

#[test]
fn a_duplicate_accept_for_a_listed_peer_sends_nothing() {
    assert!(answered_by_listed_link(true, true, false));
}

#[test]
fn a_refusal_is_always_sent() {
    assert!(!answered_by_listed_link(false, true, false));
    assert!(!answered_by_listed_link(false, true, true));
}

#[test]
fn an_accept_for_an_unlisted_peer_is_sent() {
    assert!(!answered_by_listed_link(true, false, false));
    assert!(!answered_by_listed_link(true, false, true));
}
