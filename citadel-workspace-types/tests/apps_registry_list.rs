//! The registry list: accepted only signed by the authority over its exact bytes, well formed and
//! newer than any list already seen; each refusal beside a control that is accepted.

use citadel_app_signature::AppSigningKey;
use citadel_workspace_types::apps_registry::{accept_list, ListRefusal, RegistryList, SignedList};
use serde_json::{json, Value};

// Fixture seeds: fixed so a failure is reproducible. Neither is, or derives, a real key.
const AUTHORITY: [u8; 32] = [11; 32];
const OTHER: [u8; 32] = [13; 32];

fn author_key() -> String {
    AppSigningKey::from_seed(&[7; 32]).public_key_hex()
}

fn list(list_version: u64) -> Value {
    json!({
        "format": 1,
        "list_version": list_version,
        "apps": [
            { "id": "net.avarok.compute-pool", "author_key": author_key(), "versions": [
                { "version": "1.0.0", "manifest_sha256": "aa".repeat(32) }], "yanked": [] },
            { "id": "net.avarok.synchronized-work", "author_key": author_key(), "versions": [
                { "version": "1.0.0", "manifest_sha256": "bb".repeat(32) },
                { "version": "1.1.0", "manifest_sha256": "cc".repeat(32) }],
              "yanked": [{ "version": "1.1.0", "reason": "breaks offline edits" }] }
        ]
    })
}

fn signed(value: &Value, seed: &[u8; 32]) -> SignedList {
    let text = value.to_string();
    SignedList {
        signature: AppSigningKey::from_seed(seed).sign_list(text.as_bytes()),
        list: text,
    }
}

fn authority() -> String {
    AppSigningKey::from_seed(&AUTHORITY).public_key_hex()
}

#[test]
fn a_list_the_authority_signed_is_accepted_and_answers_for_each_app() {
    let list = accept_list(&authority(), &signed(&list(5), &AUTHORITY), Some(4)).unwrap();
    assert_eq!(
        list.author_key_for("net.avarok.compute-pool"),
        Some(author_key().as_str())
    );
    assert_eq!(list.author_key_for("net.avarok.docs"), None);
    let work = list.app("net.avarok.synchronized-work").unwrap();
    assert!(work.is_yanked("1.1.0") && !work.is_yanked("1.0.0"));
    assert_eq!(
        work.latest().unwrap().version,
        "1.0.0",
        "the yanked 1.1.0 is passed over"
    );
}

#[test]
fn a_list_signed_by_another_key_or_changed_after_signing_is_refused() {
    assert!(matches!(
        accept_list(&authority(), &signed(&list(5), &OTHER), None),
        Err(ListRefusal::Signature(_))
    ));
    let mut changed = signed(&list(5), &AUTHORITY);
    changed.list = changed.list.replace("breaks offline edits", "fine");
    assert!(matches!(
        accept_list(&authority(), &changed, None),
        Err(ListRefusal::Signature(_))
    ));
    assert!(accept_list(&authority(), &signed(&list(5), &AUTHORITY), None).is_ok());
}

#[test]
fn a_list_not_newer_than_one_seen_is_refused() {
    let five = signed(&list(5), &AUTHORITY);
    assert_eq!(
        accept_list(&authority(), &five, Some(5)),
        Err(ListRefusal::Replayed {
            seen: 5,
            offered: 5
        })
    );
    assert_eq!(
        accept_list(&authority(), &five, Some(6)),
        Err(ListRefusal::Replayed {
            seen: 6,
            offered: 5
        })
    );
    assert!(accept_list(&authority(), &five, Some(4)).is_ok());
}

#[test]
fn malformed_entries_are_refused() {
    let refused = |change: &dyn Fn(&mut Value)| {
        let mut value = list(1);
        change(&mut value);
        matches!(
            RegistryList::from_bytes(value.to_string().as_bytes()),
            Err(ListRefusal::Entry(_))
        )
    };
    assert!(
        refused(&|v| v["apps"].as_array_mut().unwrap().reverse()),
        "out of id order"
    );
    assert!(refused(&|v| v["apps"][0]["id"] = json!("Not An Id")));
    assert!(refused(&|v| v["apps"][0]["author_key"] = json!("ab")));
    assert!(
        refused(&|v| v["apps"][1]["versions"].as_array_mut().unwrap().reverse()),
        "versions descend"
    );
    assert!(refused(&|v| v["apps"][0]["versions"] = json!([])));
    assert!(refused(
        &|v| v["apps"][0]["versions"][0]["manifest_sha256"] = json!("x")
    ));
    assert!(
        refused(&|v| v["apps"][0]["yanked"] = json!([{ "version": "9.9.9", "reason": "r" }])),
        "yank of nothing"
    );
    assert!(!refused(&|_| {}));
    let mut wrong_format = list(1);
    wrong_format["format"] = json!(2);
    assert_eq!(
        RegistryList::from_bytes(wrong_format.to_string().as_bytes()),
        Err(ListRefusal::Format)
    );
}
