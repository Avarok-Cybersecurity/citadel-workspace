use super::*;
use citadel_internal_service_types::LocalDBGetAllKVSuccess;
use std::collections::HashMap;

const V: u64 = 1001;
const M: u64 = 2002;
const DOCUMENT_OF_V: &[u8] =
    br#"{"metadata":{"id":"a","title":"t","peerCid":"1001","creatorCid":"3003"},"state":[]}"#;
const DOCUMENT_OF_M: &[u8] =
    br#"{"metadata":{"id":"b","title":"t","peerCid":"3003","creatorCid":"2002"},"state":[]}"#;

/// The window of a connection attached to M's session only, on an agent that holds V and M.
fn window_of_m() -> Window {
    Window::new(HashSet::from([M]), HashSet::from([V, M]))
}

fn stored() -> HashMap<String, Vec<u8>> {
    [
        ("citadel_sessions", &b"saved"[..]),
        ("sign-in/v2/dGVuYW50/1001", b"hint"),
        ("pending_peer_requests", b"[]"),
        ("live_doc_index", b"[\"a\",\"b\"]"),
        ("live_doc_a", DOCUMENT_OF_V),
        ("live_doc_b", DOCUMENT_OF_M),
        ("msgs_with_peer_1001_with_2002_metadata", b"v's"),
        ("msgs_with_peer_2002_with_1001_metadata", b"m's"),
        ("msgs_with_peer_2002_metadata", b"whose?"),
        ("agent_account_preferences_1001", b"v's"),
        ("ilm_unsent_2002_1001", b"m's"),
        ("some_record_1001", b"?"),
    ]
    .into_iter()
    .map(|(key, value)| (key.to_string(), value.to_vec()))
    .collect()
}

fn sorted(mut keys: Vec<String>) -> Vec<String> {
    keys.sort();
    keys
}

#[test]
fn a_list_shows_a_window_the_shared_records_and_its_own_accounts() {
    let listed = HandledRequestResult {
        response: InternalServiceResponse::LocalDBGetAllKVSuccess(LocalDBGetAllKVSuccess {
            cid: SHARED_STORE,
            peer_cid: None,
            map: stored(),
            request_id: None,
        }),
        uuid: Uuid::nil(),
    };
    let InternalServiceResponse::LocalDBGetAllKVSuccess(shown) =
        shown_to(&window_of_m(), listed).response
    else {
        panic!("not a list")
    };
    assert_eq!(
        sorted(shown.map.into_keys().collect()),
        [
            "citadel_sessions",
            "ilm_unsent_2002_1001",
            "live_doc_b",
            "live_doc_index",
            "msgs_with_peer_2002_with_1001_metadata",
            "pending_peer_requests",
            "sign-in/v2/dGVuYW50/1001",
        ]
    );
}

#[test]
fn a_clear_removes_the_shared_records_and_its_own_accounts_and_no_others() {
    let window = window_of_m();
    let cleared = sorted(
        stored()
            .into_keys()
            .filter(|key| window.writes(key))
            .collect(),
    );
    assert_eq!(
        cleared,
        [
            "citadel_sessions",
            "ilm_unsent_2002_1001",
            "msgs_with_peer_2002_with_1001_metadata",
            "sign-in/v2/dGVuYW50/1001",
        ]
    );
}

#[test]
fn a_connection_attached_to_no_session_uses_only_the_shared_records() {
    let window = Window::new(HashSet::new(), HashSet::from([V, M]));
    let readable = sorted(
        stored()
            .into_iter()
            .filter(|(key, value)| window.reads(key, value))
            .map(|(key, _)| key)
            .collect(),
    );
    assert_eq!(
        readable,
        [
            "citadel_sessions",
            "live_doc_index",
            "pending_peer_requests",
            "sign-in/v2/dGVuYW50/1001",
        ]
    );
}

/// A conversation stored under its peer alone, from before the key named the owner: nothing
/// reads it, and it stays as it is. Modelled on a map, as a window cannot put one in a store.
#[test]
fn a_conversation_keyed_by_its_peer_alone_is_untouched_by_every_connection() {
    let old_shape = ["msgs_with_peer_2002_metadata", "msgs_with_peer_2002_0"];
    let held: HashMap<String, Vec<u8>> = old_shape
        .iter()
        .map(|key| (key.to_string(), format!("bytes of {key}").into_bytes()))
        .collect();
    let local = HashSet::from([V, M]);
    for attached in [HashSet::from([V]), HashSet::from([M]), HashSet::new()] {
        let window = Window::new(attached, local.clone());
        let mut store = held.clone();
        for (key, value) in &held {
            // A set or a delete of it is refused, and so is a read.
            assert!(!window.writes(key), "{key} was written");
            assert!(!window.reads(key, value), "{key} was read");
        }
        // A clear removes what the window may write.
        store.retain(|key, _| !window.writes(key));
        assert_eq!(store, held);
    }
}
