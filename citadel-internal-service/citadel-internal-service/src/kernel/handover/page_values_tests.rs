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

const NOTED: &str = "ilm_requeue_done_7";

fn sent(values: &[(&str, &[u8])]) -> Option<Vec<u8>> {
    let values = values.iter();
    let values: Values = values
        .map(|(key, value)| (key.to_string(), value.to_vec()))
        .collect();
    PageValuesPort::<super::super::roots_support::R>::encode(&values).unwrap()
}

#[tokio::test]
async fn delivery_notes_among_the_values_are_left_out_and_the_rest_is_stored() {
    let port = PageValuesPort {
        backend: agent(InstalledAgent).await.accounts,
    };
    let own =
        port.backend
            .store_byte_map_value(AGENT, NO_PEER, DATA_MAP_KEY, NOTED, b"its own".to_vec());
    let _none = own.await.unwrap();
    let values = sent(&[
        (NOTED, b"another's"),
        ("ilm_pending_scan_done_7", b"1"),
        ("another", b"as it is"),
    ]);
    let written = port.write(AccountRecordKey::PageValues, values).await;

    let stored = sent(&[("another", b"as it is")]);
    assert_eq!(written.unwrap(), digest(stored.as_deref()));
    let all = port
        .backend
        .get_byte_map_values_by_key(AGENT, NO_PEER, DATA_MAP_KEY)
        .await
        .unwrap();
    assert_eq!(all[NOTED], b"its own");
    assert!(!all.contains_key("ilm_pending_scan_done_7"), "{all:?}");
}

#[tokio::test]
async fn values_that_name_a_setting_of_the_agent_are_refused_whole() {
    let port = PageValuesPort {
        backend: agent(InstalledAgent).await.accounts,
    };
    let values = sent(&[("agent:setting", b"1"), ("another", b"as it is")]);
    let written = port.write(AccountRecordKey::PageValues, values).await;
    assert!(written.is_err());
    assert_eq!(port.values().await.unwrap(), Values::new());
}
