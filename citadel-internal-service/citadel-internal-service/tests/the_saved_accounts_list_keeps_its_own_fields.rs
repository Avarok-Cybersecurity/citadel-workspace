//! The saved-accounts list holds the fields a page shows before sign-in. The agent gives and
//! stores it with those fields only.

use crate::an_accounts_records_in_the_shared_store_are_its_own::{get, set};
use crate::common::{open_localhost_connection, setup_log, two_sessions_on_one_service_at};
use std::error::Error;

const SAVED_ACCOUNTS: &str = "citadel_sessions";
/// A made-up list whose first entry has two fields more.
const STORED: &str = r#"{"sessions":[{"username":"ada","serverAddress":"127.0.0.1:1","cid":{"__bigint__":"18446744073709551615"},"password":"made-up-one","serverPassword":"made-up-two"},{"username":"bo","serverAddress":"127.0.0.1:2"}],"activeSessionIndex":1}"#;
const KEPT: &str = r#"{"sessions":[{"username":"ada","serverAddress":"127.0.0.1:1","cid":{"__bigint__":"18446744073709551615"}},{"username":"bo","serverAddress":"127.0.0.1:2"}],"activeSessionIndex":1}"#;

#[tokio::test(flavor = "multi_thread")]
async fn a_stored_list_is_read_back_with_the_kept_fields_only() -> Result<(), Box<dyn Error>> {
    setup_log();
    let (agent, (first_tx, mut first_rx, _), _second) =
        two_sessions_on_one_service_at("saved-accounts").await?;
    let (other_tx, mut other_rx) = open_localhost_connection(agent).await?;

    set(
        (&first_tx, &mut first_rx),
        SAVED_ACCOUNTS,
        STORED.as_bytes(),
    )
    .await
    .expect("a window stores the list");
    for (name, window) in [
        ("the window that stored it", (&first_tx, &mut first_rx)),
        ("an unattached connection", (&other_tx, &mut other_rx)),
    ] {
        let read = get(window, SAVED_ACCOUNTS)
            .await
            .expect("the list is shared");
        let read: serde_json::Value = serde_json::from_slice(&read)?;
        let kept: serde_json::Value = serde_json::from_str(KEPT)?;
        assert_eq!(read, kept, "what {name} reads");
    }

    // A list that is not one the agent reads is stored and read back byte for byte.
    set(
        (&other_tx, &mut other_rx),
        SAVED_ACCOUNTS,
        b"\xffnot a list",
    )
    .await
    .expect("the list is stored");
    assert_eq!(
        get((&first_tx, &mut first_rx), SAVED_ACCOUNTS).await,
        Ok(b"\xffnot a list".to_vec())
    );
    Ok(())
}

mod at_start {
    //! A store on disk that holds a list with two fields more before the agent opens it. The
    //! agent notes whose entry has them, and leaves the stored list as it is: the list moves
    //! between agents with a page's other values, where a write of the agent's own would outrank
    //! what a browser added meanwhile. A window is given the kept fields of every entry; once a
    //! window stores the list again, the store's files hold those only; and the accounts sign in
    //! as before.

    use crate::common;
    use crate::support::{
        expect, open, register, sign_in_after_restart, spawn_server, start_agent_process,
        temp_store, username,
    };
    use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
    use citadel_sdk::backend_kv_store::DATA_MAP_KEY;
    use citadel_sdk::prelude::{AccountManager, BackendType, StackedRatchet};
    use serde_json::{json, Value};
    use std::error::Error;
    use std::path::Path;
    use uuid::Uuid;

    const SAVED_ACCOUNTS: &str = "citadel_sessions";
    /// Made up for this test; no account has either.
    const VALUES: [&str; 2] = ["made-up-value-one", "made-up-value-two"];

    async fn stored(store: &Path, key: &str) -> Result<Option<Vec<u8>>, Box<dyn Error>> {
        let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
        let accounts =
            AccountManager::<StackedRatchet, StackedRatchet>::new(backend, None, None, None)
                .await?;
        Ok(accounts
            .get_persistence_handler()
            .get_byte_map_value(0, 0, DATA_MAP_KEY, key)
            .await?)
    }

    fn note_key(account: &str) -> String {
        format!("agent:saved_account_fields_not_kept:{account}")
    }

    /// Whether any file under `dir` holds `text`.
    fn holds(dir: &Path, text: &str) -> bool {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return false;
        };
        entries.flatten().any(|entry| {
            let path = entry.path();
            if path.is_dir() {
                return holds(&path, text);
            }
            std::fs::read(&path).is_ok_and(|bytes| {
                bytes
                    .windows(text.len())
                    .any(|window| window == text.as_bytes())
            })
        })
    }

    #[tokio::test]
    async fn a_stored_list_keeps_the_fields_a_page_shows() -> Result<(), Box<dyn Error>> {
        common::setup_log();
        let port = spawn_server().await?;
        let store = temp_store();
        let typed = format!("localhost:{port}");
        let names = [username(), username()];

        // Two accounts, registered and signed out, and their agent ended.
        let (agent, process) = start_agent_process(&store).await?;
        let (mut sink, mut stream) = open(agent).await?;
        let mut cids = Vec::new();
        for name in &names {
            let cid = register(&mut sink, &mut stream, &typed, name).await??;
            let request_id = Uuid::new_v4();
            common::send(
                &mut sink,
                InternalServiceRequest::Disconnect { request_id, cid },
            )
            .await?;
            expect(&mut stream, |response| {
                common::group_rejoin::signed_out(&response, cid, request_id).then_some(())
            })
            .await?;
            cids.push(cid);
        }
        drop((sink, stream));
        process.exit().await?;

        // The list, written by the store itself: the first entry has both fields that are not
        // kept, the second neither.
        let entry = |at: usize| {
            json!({
                "username": names[at],
                "serverAddress": typed,
                "fullName": "A Person",
                "lastConnected": 1_700_000_000_000_u64,
                "cid": { "__bigint__": cids[at].to_string() },
            })
        };
        let kept = json!({ "sessions": [entry(0), entry(1)], "activeSessionIndex": 1 });
        let mut stored_list = kept.clone();
        stored_list["sessions"][0]["password"] = json!(VALUES[0]);
        stored_list["sessions"][0]["serverPassword"] = json!(VALUES[1]);
        let stored_list = serde_json::to_string(&stored_list)?;
        {
            let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
            let accounts =
                AccountManager::<StackedRatchet, StackedRatchet>::new(backend, None, None, None)
                    .await?;
            let _before = accounts
                .get_persistence_handler()
                .store_byte_map_value(
                    0,
                    0,
                    DATA_MAP_KEY,
                    SAVED_ACCOUNTS,
                    stored_list.clone().into_bytes(),
                )
                .await?;
        }
        for value in VALUES {
            assert!(holds(&store, value), "the store was not seeded");
        }

        // The agent starts on that store, and a window reads the list.
        let (agent, process) = start_agent_process(&store).await?;
        let (mut sink, mut stream) = open(agent).await?;
        let request_id = Uuid::new_v4();
        common::send(
            &mut sink,
            InternalServiceRequest::LocalDBGetKV {
                request_id,
                cid: 0,
                peer_cid: None,
                key: SAVED_ACCOUNTS.to_string(),
            },
        )
        .await?;
        let read = expect(&mut stream, |response| match response {
            InternalServiceResponse::LocalDBGetKVSuccess(found) => Some(Ok(found.value)),
            InternalServiceResponse::LocalDBGetKVFailure(failed) => Some(Err(failed.message)),
            _ => None,
        })
        .await??;
        assert_eq!(serde_json::from_slice::<Value>(&read)?, kept);
        // The stored list is as it was: the agent wrote none of its own.
        assert!(
            holds(&store, &stored_list),
            "the agent wrote the list as it started"
        );

        // A page stores the list it read, as it does when an account signs in.
        let request_id = Uuid::new_v4();
        common::send(
            &mut sink,
            InternalServiceRequest::LocalDBSetKV {
                request_id,
                cid: 0,
                peer_cid: None,
                key: SAVED_ACCOUNTS.to_string(),
                value: read,
            },
        )
        .await?;
        expect(&mut stream, |response| match response {
            InternalServiceResponse::LocalDBSetKVSuccess(_) => Some(Ok(())),
            InternalServiceResponse::LocalDBSetKVFailure(failed) => Some(Err(failed.message)),
            _ => None,
        })
        .await??;

        // The accounts sign in as before.
        for (name, cid) in names.iter().zip(&cids) {
            let signed_in = sign_in_after_restart(&mut sink, &mut stream, &typed, name).await?;
            assert_eq!(signed_in, *cid, "{name} signed in as another account");
        }
        drop((sink, stream));
        process.exit().await?;

        // No file of the store holds either value.
        for value in VALUES {
            assert!(
                !holds(&store, value),
                "a file of the store holds a value that is not kept"
            );
        }

        // The note names the account, the fields and a time, and no value; the entry that
        // carried neither field has none.
        let note = stored(&store, &note_key(&cids[0].to_string()))
            .await?
            .expect("a note about the entry that carried the fields");
        let note: Value = serde_json::from_slice(&note)?;
        assert_eq!(note["fields"], json!(["password", "serverPassword"]));
        assert!(note["seen_at_ms"].as_u64().is_some_and(|at| at > 0));
        assert_eq!(note.as_object().map(|note| note.len()), Some(2));
        assert_eq!(stored(&store, &note_key(&cids[1].to_string())).await?, None);
        assert_eq!(stored(&store, &note_key("unattributed")).await?, None);
        let _ = std::fs::remove_dir_all(&store);
        Ok(())
    }
}
