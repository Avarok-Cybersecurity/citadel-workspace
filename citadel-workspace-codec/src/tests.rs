//! The codec's checks, natively: what it reads it reads through the protocol's types, and what
//! it writes is the JSON the kernel reads (serde_json over the same types). The page's shapes
//! (BigInt, Uint8Array, null, plain objects) are held by citadel-workspace-client-ts's tests,
//! which load the built module.

use super::{read, write};

const APPEND: &str = r#"{"Request":{"Documents":{"Append":{"node_id":"n1","doc_version":2,"update":[0,1,255],"client_seq":18446744073709551615}}}}"#;

#[test]
fn a_payload_is_written_back_as_the_same_json() {
    let payload = read(APPEND.as_bytes()).unwrap();
    assert_eq!(String::from_utf8(write(&payload).unwrap()).unwrap(), APPEND);
}

#[test]
fn a_u64_keeps_every_bit() {
    let written = write(&read(APPEND.as_bytes()).unwrap()).unwrap();
    assert!(String::from_utf8(written)
        .unwrap()
        .contains("18446744073709551615"));
}

#[test]
fn json_that_is_not_a_payload_is_refused_not_cast() {
    for bad in [
        r#"{"Request":{"Documents":{"Append":{"node_id":"n1","doc_version":2,"update":[0],"client_seq":-1}}}}"#,
        r#"{"Request":{"Documents":{"Append":{"node_id":"n1","doc_version":2,"update":"AAE=","client_seq":1}}}}"#,
        r#"{"Request":{"Documents":{"Append":{"node_id":"n1","doc_version":2,"client_seq":1}}}}"#,
        r#"{"Request":{"NoSuchRequest":{}}}"#,
        r#"{"Response":{"Error":"Not in workspace"},"Request":"ListWorkspaces"}"#,
        r#"[1,2,3]"#,
        "{",
    ] {
        assert!(read(bad.as_bytes()).is_err(), "{bad} was read");
    }
}

#[test]
fn a_refusal_names_where_not_what() {
    let secret = r#"{"Request":{"Documents":{"Append":{"node_id":"n1","doc_version":"hunter2","update":[0],"client_seq":1}}}}"#;
    let err = read(secret.as_bytes()).unwrap_err();
    assert!(!err.contains("hunter2"), "{err}");
    assert!(err.contains("line 1 column"), "{err}");
}

#[test]
fn a_pq_oauth_consent_request_and_its_refusal_are_read() {
    for json in [
        r#"{"Request":{"ExternalApps":{"Describe":{"attempt":"cwa_x"}}}}"#,
        r#"{"Response":{"ExternalApps":{"Refused":{"reason":"stale_session","detail":"d"}}}}"#,
    ] {
        assert_eq!(
            String::from_utf8(write(&read(json.as_bytes()).unwrap()).unwrap()).unwrap(),
            json
        );
    }
}

#[test]
fn whats_new_is_claimed_and_answered_with_a_required_show_update() {
    for json in [
        r#"{"Request":"ClaimNewFeatures"}"#,
        r#"{"Response":{"NewFeatures":{"show_update":true}}}"#,
        r#"{"Response":{"NewFeatures":{"show_update":false}}}"#,
    ] {
        let written = write(&read(json.as_bytes()).unwrap()).unwrap();
        assert_eq!(String::from_utf8(written).unwrap(), json);
    }
    assert!(read(br#"{"Response":{"NewFeatures":{}}}"#).is_err());
}

/// A server from before `ClaimNewFeatures` cannot read the request and answers with the refusal
/// its frame decoder writes (kernel documents/frame.rs), which names the variant: still a payload
/// the page reads, so it can take it for "nothing new" rather than fail the socket.
#[test]
fn an_older_servers_refusal_of_the_claim_is_read() {
    let json = r#"{"Response":{"Error":"Invalid command. Failed serde_json deserialization: unknown variant `ClaimNewFeatures`, expected one of `GetWorkspace` at line 1 column 31"}}"#;
    let written = write(&read(json.as_bytes()).unwrap()).unwrap();
    assert_eq!(String::from_utf8(written).unwrap(), json);
}

/// A page from before a permission existed edits a role by what it changes, never by sending the
/// whole set, so a right it does not know cannot be saved away; and a page that names one the
/// server does not know has its whole request refused, so nothing of it is applied.
#[test]
fn a_role_edit_says_only_what_it_changes_and_an_unknown_permission_refuses_it_whole() {
    let edit = |permission: &str| {
        format!(
            r#"{{"Request":{{"Roles":{{"Update":{{"id":"admin","changes":[{{"Revoke":["ViewContent"]}},{{"Grant":["{permission}"]}}]}}}}}}}}"#
        )
    };
    let json = edit("AppInstallAllowPublicWeb");
    let written = write(&read(json.as_bytes()).unwrap()).unwrap();
    assert_eq!(String::from_utf8(written).unwrap(), json);
    assert!(read(edit("FromANewerPage").as_bytes()).is_err());
}
