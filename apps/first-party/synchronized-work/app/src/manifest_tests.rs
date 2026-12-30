//! The manifest says what the pinned `sw-app` compiles with (SSOT across the two repositories):
//! the id, the `citadel.session` server, the `net.host` host and `limits.session`. The host
//! enforces the manifest; the app sizes and paces itself by its constants; they must agree.

use serde_json::{json, Value};
use sw_app::{config, sign_in};

fn manifest() -> Value {
    serde_json::from_str(include_str!("../../manifest.json")).unwrap()
}

fn capability(m: &Value, cap: &str) -> Value {
    let caps = m["capabilities"].as_array().unwrap();
    let found = caps.iter().find(|c| c["cap"] == cap);
    found.unwrap_or_else(|| panic!("no {cap}")).clone()
}

#[test]
fn the_manifest_names_the_id_server_host_and_session_limits_sw_app_runs_with() {
    let m = manifest();
    assert_eq!(m["id"], config::APP_ID);
    assert_eq!(
        capability(&m, "citadel.session")["servers"],
        json!([config::SERVER])
    );
    assert_eq!(
        capability(&m, "net.host")["hosts"],
        json!([config::POLL_HOST])
    );
    let session = &m["limits"]["session"];
    assert_eq!(
        session["max_msg_bytes"],
        json!(config::SESSION.max_msg_bytes)
    );
    assert_eq!(
        session["max_msgs_per_s"],
        json!(config::SESSION.max_msgs_per_s)
    );
    let (max_msg_bytes, max_msgs_per_s) = config::NOTES_TOPIC_LIMITS;
    assert_eq!(
        m["limits"]["topics"],
        json!({ "max_msg_bytes": max_msg_bytes, "max_msgs_per_s": max_msgs_per_s })
    );
    for cap in ["group.topic.subscribe", "group.topic.publish"] {
        assert_eq!(capability(&m, cap)["topics"], json!([config::NOTES_TOPIC]));
    }
    // The app paces its own host calls below this rate (sw-app's pacing test).
    assert_eq!(
        m["limits"]["max_call_rate_per_s"],
        json!(config::MAX_CALL_RATE_PER_S)
    );
}

#[test]
fn the_manifest_asks_for_what_the_app_calls_and_nothing_this_build_does_not() {
    let m = manifest();
    let caps: Vec<&str> = m["capabilities"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["cap"].as_str().unwrap())
        .collect();
    let want = [
        "canvas",
        "citadel.session",
        "net.host",
        "storage.user",
        "notifications",
        "clipboard.write",
        "ui.conversation",
        "storage.local",
        "random",
        "clock",
        "group.topic.subscribe",
        "group.topic.publish",
    ];
    assert_eq!(caps, want);
    assert!(m.get("opens").is_none());
}

/// On a page, on a page and those below it, and for one member alone (`sw-app` names itself apart
/// there).
#[test]
fn it_is_added_for_a_page_or_for_oneself() {
    let m = manifest();
    assert_eq!(m["scopes"], json!(["node", "node_tree", "self"]));
    assert_ne!(sign_in::DEVICE_NAME, sign_in::PERSONAL_DEVICE_NAME);
}

/// Without these the app is what it was before it had them, on a workspace whose admin says no.
#[test]
fn what_the_conversation_and_the_notes_need_is_optional() {
    let m = manifest();
    for cap in [
        "ui.conversation",
        "storage.local",
        "random",
        "clock",
        "group.topic.subscribe",
        "group.topic.publish",
    ] {
        assert_eq!(capability(&m, cap)["optional"], json!(true), "{cap}");
    }
}
