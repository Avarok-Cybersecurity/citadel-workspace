use super::*;
use citadel_internal_service_types::{LocalDBGetAllKVSuccess, LocalDBGetKVSuccess};
use uuid::Uuid;

/// A made-up list of two entries, one with both fields that are not kept.
const STORED: &str = r#"{"sessions":[{"username":"ada","serverAddress":"127.0.0.1:1","cid":{"__bigint__":"18446744073709551615"},"lastConnected":1700000000000,"password":"made-up-one","serverPassword":"made-up-two"},{"username":"bo","serverAddress":"127.0.0.1:2","fullName":"Bo"}],"activeSessionIndex":0}"#;

fn kept() -> Vec<u8> {
    without_fields_not_kept(STORED.as_bytes()).expect("a list that carried the fields")
}

#[test]
fn the_fields_not_kept_are_taken_out_and_the_rest_of_the_list_is_kept() {
    let text = String::from_utf8(kept()).expect("JSON text");
    assert!(!text.contains("made-up"), "a value was kept");
    assert!(!text.contains("assword"), "a field was kept");
    let after: Value = serde_json::from_str(&text).expect("still a list");
    let mut expected: Value = serde_json::from_str(STORED).expect("the fixture");
    let first = expected["sessions"][0].as_object_mut().expect("an entry");
    first.remove("password");
    first.remove("serverPassword");
    assert_eq!(after, expected);
    // The account number, larger than a float holds exactly, is as it was.
    assert!(text.contains(r#"{"__bigint__":"18446744073709551615"}"#));
}

#[test]
fn a_list_without_the_fields_is_left_exactly_as_it_is() {
    let current = br#"{ "sessions": [ {"username":"ada", "cid":{"__bigint__":"7"}} ] }"#;
    assert_eq!(cleaned(current), None);
    assert_eq!(cleaned(br#"{"sessions":[]}"#), None);
}

#[test]
fn a_value_that_is_not_such_a_list_is_left_exactly_as_it_is() {
    for odd in [
        &b"not json at all"[..],
        b"",
        b"[]",
        br#"{"sessions":"password"}"#,
        br#"{"password":"at the top, not in an entry"}"#,
        br#"{"sessions":["password", 3, null]}"#,
        b"\xff\xfe",
    ] {
        assert_eq!(cleaned(odd), None);
    }
}

fn window_stores(key: &str, value: &[u8]) -> Vec<u8> {
    let request = InternalServiceRequest::LocalDBSetKV {
        request_id: Uuid::nil(),
        cid: SHARED_STORE,
        peer_cid: None,
        key: key.to_string(),
        value: value.to_vec(),
    };
    match as_stored(request) {
        InternalServiceRequest::LocalDBSetKV { value, .. } => value,
        other => panic!("not a write: {other:?}"),
    }
}

#[test]
fn a_list_a_window_stores_is_kept_without_the_fields() {
    assert_eq!(window_stores(SAVED_ACCOUNTS_KEY, STORED.as_bytes()), kept());
    // Any other key, and a list with nothing to remove, is stored byte for byte.
    assert_eq!(
        window_stores("another_key", STORED.as_bytes()),
        STORED.as_bytes()
    );
    assert_eq!(
        window_stores(SAVED_ACCOUNTS_KEY, b"not a list"),
        b"not a list"
    );
}

#[test]
fn a_window_is_given_the_list_without_the_fields() {
    let alone = InternalServiceResponse::LocalDBGetKVSuccess(LocalDBGetKVSuccess {
        cid: SHARED_STORE,
        peer_cid: None,
        key: SAVED_ACCOUNTS_KEY.to_string(),
        value: STORED.as_bytes().to_vec(),
        request_id: None,
    });
    let InternalServiceResponse::LocalDBGetKVSuccess(served) = as_served(alone) else {
        panic!("not a read")
    };
    assert_eq!(served.value, kept());

    let among = InternalServiceResponse::LocalDBGetAllKVSuccess(LocalDBGetAllKVSuccess {
        cid: SHARED_STORE,
        peer_cid: None,
        map: [
            (SAVED_ACCOUNTS_KEY.to_string(), STORED.as_bytes().to_vec()),
            ("another_key".to_string(), STORED.as_bytes().to_vec()),
        ]
        .into(),
        request_id: None,
    });
    let InternalServiceResponse::LocalDBGetAllKVSuccess(served) = as_served(among) else {
        panic!("not a list of the store")
    };
    assert_eq!(served.map[SAVED_ACCOUNTS_KEY], kept());
    assert_eq!(served.map["another_key"], STORED.as_bytes());
}

#[test]
fn a_note_names_the_account_the_fields_and_a_time_and_holds_no_value() {
    let list = br#"{"sessions":[
        {"username":"ada","cid":{"__bigint__":"11"},"password":"made-up-one","serverPassword":"made-up-two"},
        {"username":"bo","password":"made-up-three"},
        {"username":"cy","serverPassword":"made-up-four"},
        {"username":"di","cid":"44"}]}"#;
    let found = cleaned(list).expect("a list that carried the fields");
    // The agent holds bo as account 22, and no account named cy.
    let held = HashMap::from([("bo".to_string(), 22)]);
    let notes: HashMap<String, Value> = notes(&found.carriers, 1_700, &held)
        .into_iter()
        .map(|(key, note)| {
            let text = String::from_utf8(note).expect("JSON text");
            assert!(!text.contains("made-up"), "a note holds a value");
            (key, serde_json::from_str(&text).expect("JSON"))
        })
        .collect();
    assert_eq!(
        notes,
        HashMap::from([
            (
                note_key(11),
                json!({ "seen_at_ms": 1_700, "fields": ["password", "serverPassword"] })
            ),
            (
                note_key(22),
                json!({ "seen_at_ms": 1_700, "fields": ["password"] })
            ),
            (
                unattributed_note_key(),
                json!([{ "username": "cy", "seen_at_ms": 1_700, "fields": ["serverPassword"] }])
            ),
        ])
    );
    // A note's key is the agent's own: no window reads or writes it.
    assert!(crate::kernel::requests::local_db::reserved_key(&note_key(11)).is_some());
    assert!(crate::kernel::requests::local_db::reserved_key(&unattributed_note_key()).is_some());
}

#[test]
fn a_page_values_record_leaves_without_the_fields_and_is_otherwise_as_it_was() {
    let other = ("another_key".to_string(), STORED.as_bytes().to_vec());
    let with = |list: Vec<u8>| -> BTreeMap<String, Vec<u8>> {
        [(SAVED_ACCOUNTS_KEY.to_string(), list), other.clone()].into()
    };
    let record = bincode2::serialize(&with(STORED.as_bytes().to_vec())).expect("a record");
    let left = in_page_values(&record).expect("a record whose list carried the fields");
    let left: BTreeMap<String, Vec<u8>> = bincode2::deserialize(&left).expect("still a record");
    assert_eq!(left, with(kept()));
    // A record with nothing to take out, and bytes that are no record, are left as they are.
    let clean = bincode2::serialize(&with(kept())).expect("a record");
    assert_eq!(in_page_values(&clean), None);
    assert_eq!(in_page_values(b"\xff"), None);
}
