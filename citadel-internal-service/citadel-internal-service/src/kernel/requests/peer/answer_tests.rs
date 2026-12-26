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

/// Live, agent 0.15.30: a call on a direct path showed no relay at all, though the relays were
/// up and granted. The view draws the relays the session remembers (`window_relay`), and a
/// window request carrying no relay config (its relay lookup failed or was refused for a minute,
/// or the request was answered for another session) erased what an earlier one had given.
mod remembered_relay {
    use super::super::relay_to_keep;
    use citadel_internal_service_types::{IceServer, PeerTurnConfig, TurnPolicy};

    fn grant(label: &str) -> PeerTurnConfig {
        PeerTurnConfig {
            policy: TurnPolicy::Fallback,
            ice_servers: vec![IceServer {
                urls: vec!["turn:relay.example:3478".into()],
                username: Some("u".into()),
                credential: Some("c".into()),
                label: Some(label.into()),
                region: None,
                priority: Some(0),
                country: None,
            }],
            expires_at: 4_000_000_000,
        }
    }

    #[test]
    fn a_request_without_relays_keeps_the_ones_already_given() {
        let held = grant("Avarok relay 1");
        assert_eq!(relay_to_keep(Some(&held), None), Some(held));
    }

    #[test]
    fn a_request_with_relays_replaces_them() {
        let held = grant("Avarok relay 1");
        let sent = grant("Avarok relay 2");
        assert_eq!(relay_to_keep(Some(&held), Some(&sent)), Some(sent));
    }

    #[test]
    fn nothing_given_is_nothing_kept() {
        assert_eq!(relay_to_keep(None, None), None);
    }
}
