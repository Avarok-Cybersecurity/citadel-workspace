use super::*;
use crate::kernel::conversations::engine::preferences_key;
use crate::kernel::conversations::requeue::{
    pending_scan_marker, pending_scan_progress, requeue_marker,
};
use crate::kernel::conversations::store::scoped;
use crate::kernel::conversations::unsent::unsent_key;
use crate::kernel::notices::raise::muted_key;

const V: u64 = 1001;
const M: u64 = 2002;

fn local() -> HashSet<u64> {
    HashSet::from([V, M])
}

fn scope(key: &str) -> KeyScope {
    key_scope(key, &local())
}

/// Built by the agent's own key builders: a key renamed there and not here fails this test.
#[test]
fn every_record_the_agent_keeps_for_an_account_is_that_accounts() {
    for key in [
        format!("{}_metadata", scoped(V, M)),
        format!("{}_3", scoped(V, M)),
        unsent_key(V, M),
        requeue_marker(V),
        pending_scan_marker(V),
        pending_scan_progress(V),
        preferences_key(V),
        muted_key(V),
    ] {
        assert_eq!(scope(&key), KeyScope::Owned(V), "{key}");
    }
}

#[test]
fn the_pages_contact_request_lists_are_their_accounts() {
    assert_eq!(scope("pending_peer_requests_1001"), KeyScope::Owned(V));
    assert_eq!(scope("outgoing_peer_requests_2002"), KeyScope::Owned(M));
    // From before they were kept per account: read, never written.
    assert_eq!(scope("pending_peer_requests"), KeyScope::SharedReadOnly);
    assert_eq!(scope("outgoing_peer_requests"), KeyScope::SharedReadOnly);
}

/// With the tests around it, every key a released page has kept in this store (pages from
/// 0.13.0 on; earlier ones add writes of `live_doc_*`): none falls to the unknown-shape rule.
#[test]
fn what_a_window_reads_before_anyone_signs_in_is_shared() {
    for key in [
        "citadel_sessions",
        "sign-in/v2/d29yay5hdmFyb2submV0/1001",
        "passkey-login/v1/work.avarok.net/account/YWxpY2U",
        "passkey-login/v1/work.avarok.net/cred/YWxpY2U/Zm9vMTIz",
        "known_servers",
        "server_auto_connect_enabled",
        "user_disconnected_sessions",
        "p2p_messages_conversations",
    ] {
        assert_eq!(scope(key), KeyScope::Shared, "{key}");
    }
}

#[test]
fn a_record_whose_key_names_no_owner_is_no_windows() {
    for key in [
        "msgs_with_peer_2002_metadata",
        "msgs_with_peer_2002_3",
        "agent_account_muted_",
        "ilm_unsent_x_1",
    ] {
        assert_eq!(scope(key), KeyScope::Unattributed, "{key}");
    }
}

#[test]
fn a_key_of_no_known_shape_that_carries_a_local_account_number_is_no_windows() {
    assert_eq!(scope("some_new_record_1001"), KeyScope::Unattributed);
    assert_eq!(scope("new:2002:rows"), KeyScope::Unattributed);
    // A number no account here has is only a number.
    assert_eq!(scope("some_new_record_77"), KeyScope::Shared);
}

#[test]
fn an_older_pages_document_is_read_by_the_accounts_its_value_names() {
    assert_eq!(scope("live_doc_7f3c"), KeyScope::NamedInValue);
    assert_eq!(scope("live_doc_index"), KeyScope::SharedReadOnly);
    let stored = br#"{"metadata":{"id":"7f3c","title":"t","peerCid":"1001","creatorCid":"2002"},"state":[1,2]}"#;
    assert_eq!(accounts_named_in(stored), vec![V, M]);
    assert_eq!(
        accounts_named_in(br#"{"metadata":{"peerCid":1001}}"#),
        vec![V]
    );
    for not_a_document in [&b"not json"[..], b"[1001]", br#"{"metadata":"1001"}"#] {
        assert!(accounts_named_in(not_a_document).is_empty());
    }
}

#[test]
fn an_owned_key_is_used_only_by_a_connection_attached_to_its_account() {
    let attached_to_m = |account: u64| account == M;
    let may = |scope, this_use| window_may(scope, this_use, attached_to_m);
    for this_use in [Use::Read, Use::Write] {
        assert_eq!(may(KeyScope::Owned(V), this_use), Answer::Refused);
        assert_eq!(may(KeyScope::Owned(M), this_use), Answer::Allowed);
        assert_eq!(may(KeyScope::Shared, this_use), Answer::Allowed);
        assert_eq!(may(KeyScope::Unattributed, this_use), Answer::Refused);
    }
    assert_eq!(may(KeyScope::SharedReadOnly, Use::Read), Answer::Allowed);
    assert_eq!(may(KeyScope::SharedReadOnly, Use::Write), Answer::Refused);
    assert_eq!(
        may(KeyScope::NamedInValue, Use::Read),
        Answer::IfNamedInValue
    );
    assert_eq!(may(KeyScope::NamedInValue, Use::Write), Answer::Refused);
}

#[test]
fn a_logged_shape_has_no_number_and_no_long_tail() {
    assert_eq!(
        shape_of("msgs_with_peer_1001_with_2002_metadata"),
        "msgs_with_peer_#_with_#_metadata"
    );
    assert_eq!(shape_of("odd key=9"), "odd?key?#");
    assert_eq!(shape_of(&"k".repeat(200)).len(), 48);
}
