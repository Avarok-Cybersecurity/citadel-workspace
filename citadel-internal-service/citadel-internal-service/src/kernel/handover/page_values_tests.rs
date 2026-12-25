//! A browser's window values as the installed agent stores them.

use super::super::roots_support::agent;
use super::*;
use citadel_internal_service_types::LeaseHolder::InstalledAgent;

/// A list with these entry fields, as a page writes it.
fn list(entry: serde_json::Value) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({ "sessions": [entry] })).unwrap()
}

#[tokio::test]
async fn a_list_is_stored_without_the_fields_the_agent_does_not_keep() {
    let port = PageValuesPort {
        backend: agent(InstalledAgent).await.accounts,
    };
    let sent = Values::from([
        (
            SAVED_ACCOUNTS_KEY.to_string(),
            list(serde_json::json!({ "username": "a", "password": "p", "serverPassword": "s" })),
        ),
        ("another".to_string(), b"as it is".to_vec()),
    ]);
    let sent = PageValuesPort::<super::super::roots_support::R>::encode(&sent).unwrap();
    let written = port.write(AccountRecordKey::PageValues, sent).await;

    let kept = port.values().await.unwrap();
    let held: serde_json::Value = serde_json::from_slice(&kept[SAVED_ACCOUNTS_KEY]).unwrap();
    assert_eq!(
        held,
        serde_json::json!({ "sessions": [{ "username": "a" }] })
    );
    assert_eq!(kept["another"], b"as it is");
    let stored = port.stored().await.unwrap();
    let stored = stored.get(&AccountRecordKey::PageValues).unwrap();
    assert_eq!(written.unwrap(), digest(Some(stored)));
}
