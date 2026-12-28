//! Two accounts signed in through one agent, each from its own connection. The store of
//! account 0 holds each account's own records beside the shared ones: a connection reads, writes, lists and clears an account's records only while it is attached to
//! that account's session.

use crate::common::agent_ilm::{answered, require_level};
use crate::common::{open_localhost_connection, setup_log, two_sessions_on_one_service_at};
use citadel_internal_service_types::{
    ChatSecurityLevel, InternalServiceRequest, InternalServiceResponse,
};
use std::collections::HashMap;
use std::error::Error;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use uuid::Uuid;

const REFUSED: &str = "Session unavailable to this connection";
const SAVED_ACCOUNTS: &str = "citadel_sessions";

pub(crate) type Window<'a> = (
    &'a UnboundedSender<InternalServiceRequest>,
    &'a mut UnboundedReceiver<InternalServiceResponse>,
);

fn id() -> Uuid {
    Uuid::new_v4()
}

pub(crate) async fn get(window: Window<'_>, key: &str) -> Result<Vec<u8>, String> {
    let request = InternalServiceRequest::LocalDBGetKV {
        request_id: id(),
        cid: 0,
        peer_cid: None,
        key: key.to_string(),
    };
    match answered(window.0, window.1, request).await {
        InternalServiceResponse::LocalDBGetKVSuccess(found) => Ok(found.value),
        InternalServiceResponse::LocalDBGetKVFailure(failed) => Err(failed.message),
        other => panic!("not a get answer: {other:?}"),
    }
}

pub(crate) async fn set(window: Window<'_>, key: &str, value: &[u8]) -> Result<(), String> {
    let request = InternalServiceRequest::LocalDBSetKV {
        request_id: id(),
        cid: 0,
        peer_cid: None,
        key: key.to_string(),
        value: value.to_vec(),
    };
    match answered(window.0, window.1, request).await {
        InternalServiceResponse::LocalDBSetKVSuccess(_) => Ok(()),
        InternalServiceResponse::LocalDBSetKVFailure(failed) => Err(failed.message),
        other => panic!("not a set answer: {other:?}"),
    }
}

async fn delete(window: Window<'_>, key: &str) -> Result<(), String> {
    let request = InternalServiceRequest::LocalDBDeleteKV {
        request_id: id(),
        cid: 0,
        peer_cid: None,
        key: key.to_string(),
    };
    match answered(window.0, window.1, request).await {
        InternalServiceResponse::LocalDBDeleteKVSuccess(_) => Ok(()),
        InternalServiceResponse::LocalDBDeleteKVFailure(failed) => Err(failed.message),
        other => panic!("not a delete answer: {other:?}"),
    }
}

async fn list(window: Window<'_>) -> HashMap<String, Vec<u8>> {
    let request = InternalServiceRequest::LocalDBGetAllKV {
        request_id: id(),
        cid: 0,
        peer_cid: None,
    };
    match answered(window.0, window.1, request).await {
        InternalServiceResponse::LocalDBGetAllKVSuccess(listed) => listed.map,
        other => panic!("not a list: {other:?}"),
    }
}

async fn clear(window: Window<'_>) {
    let request = InternalServiceRequest::LocalDBClearAllKV {
        request_id: id(),
        cid: 0,
        peer_cid: None,
    };
    let answer = answered(window.0, window.1, request).await;
    assert!(
        matches!(answer, InternalServiceResponse::LocalDBClearAllKVSuccess(_)),
        "{answer:?}"
    );
}

fn refused<T: std::fmt::Debug>(answer: Result<T, String>, what: &str) {
    assert_eq!(answer.map(|_| ()), Err(REFUSED.to_string()), "{what}");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_accounts_records_are_used_only_from_its_own_connections() -> Result<(), Box<dyn Error>>
{
    setup_log();
    let (agent, (first_tx, mut first_rx, first), (second_tx, mut second_rx, second)) =
        two_sessions_on_one_service_at("shared-store").await?;
    let (other_tx, mut other_rx) = open_localhost_connection(agent).await?;

    // The first account's records: one the agent keeps for it, one its page keeps.
    let kept_by_agent = format!("agent_account_preferences_{first}");
    let kept_by_page = format!("pending_peer_requests_{first}");
    let saved = answered(
        &first_tx,
        &mut first_rx,
        require_level(first, second, ChatSecurityLevel::Standard),
    )
    .await;
    assert!(!saved.is_error(), "{saved:?}");
    set(
        (&first_tx, &mut first_rx),
        &kept_by_page,
        b"first's requests",
    )
    .await
    .expect("an account's connection writes its own record");
    set(
        (&first_tx, &mut first_rx),
        SAVED_ACCOUNTS,
        b"saved accounts",
    )
    .await
    .expect("a shared record is written");
    let preferences = get((&first_tx, &mut first_rx), &kept_by_agent)
        .await
        .expect("an account's connection reads the agent's record of it");

    // Neither the second account's connection nor one attached to no session uses them.
    for (name, tx, rx) in [
        ("the second account", &second_tx, &mut second_rx),
        ("an unattached connection", &other_tx, &mut other_rx),
    ] {
        for key in [&kept_by_agent, &kept_by_page] {
            refused(get((tx, rx), key).await, &format!("{name} read {key}"));
            refused(
                set((tx, rx), key, b"overwritten").await,
                &format!("{name} wrote {key}"),
            );
            refused(
                delete((tx, rx), key).await,
                &format!("{name} deleted {key}"),
            );
        }
        let listed = list((tx, rx)).await;
        assert!(
            listed.contains_key(SAVED_ACCOUNTS),
            "{name} is not shown the shared record"
        );
        for key in [&kept_by_agent, &kept_by_page] {
            assert!(!listed.contains_key(key), "{name} is shown {key}");
        }
        // A record from before keys named their owner, and a key of no known shape that
        // carries the first account's number, are nobody's to write.
        refused(
            set((tx, rx), &format!("msgs_with_peer_{first}_metadata"), b"x").await,
            &format!("{name} wrote a record keyed by the peer alone"),
        );
        refused(
            set((tx, rx), &format!("some_record_{first}"), b"x").await,
            &format!("{name} wrote an unknown shape naming the first account"),
        );
    }

    // The second account's connection uses its own record, and its clear leaves the first's.
    let seconds_own = format!("pending_peer_requests_{second}");
    set(
        (&second_tx, &mut second_rx),
        &seconds_own,
        b"second's requests",
    )
    .await
    .expect("the second account writes its own record");
    clear((&second_tx, &mut second_rx)).await;
    refused(
        get((&first_tx, &mut first_rx), &seconds_own).await,
        "the first account read the second's record",
    );
    let after = list((&first_tx, &mut first_rx)).await;
    assert_eq!(
        after.get(&kept_by_page).map(Vec::as_slice),
        Some(&b"first's requests"[..]),
        "a clear from the second account removed the first's record"
    );
    assert_eq!(
        after.get(&kept_by_agent),
        Some(&preferences),
        "a clear from the second account removed the agent's record of the first"
    );
    assert!(
        !after.contains_key(SAVED_ACCOUNTS),
        "a clear removes the shared records"
    );
    assert_eq!(
        get((&second_tx, &mut second_rx), &seconds_own)
            .await
            .unwrap_err(),
        "Key not found",
        "a connection's clear removes its own account's record"
    );
    Ok(())
}
