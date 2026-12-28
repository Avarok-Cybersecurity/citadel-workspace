//! An account deleted in the browser while the installed agent was away: the browser's list of
//! accounts, which no longer names it, is taken with the removal. What the account had among the
//! agent's page values goes with it, and that is no change of a window's.

use crate::handover::shows::asks;
use crate::handover::Done;
use crate::removal::{copy_for, handed_over, held, now_ms, settles, was_away};
use citadel_internal_service_test_common::pq_accounts::password_offer;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_types::{
    AccountPreferences, AccountRecord, AccountRecordKey, InternalServiceRequest,
    InternalServiceResponse, RecordGeneration,
};
use std::collections::BTreeMap;
use uuid::Uuid;

const LIST: &str = "citadel_sessions";
type Values = BTreeMap<String, Vec<u8>>;

async fn keeps(page: &mut Window, list: &str) -> Done {
    let (key, value) = (LIST.to_string(), list.as_bytes().to_vec());
    let request = InternalServiceRequest::LocalDBSetKV {
        request_id: Uuid::new_v4(),
        cid: 0,
        peer_cid: None,
        key,
        value,
    };
    let answer = asks(page, request).await?;
    let kept = matches!(answer, InternalServiceResponse::LocalDBSetKVSuccess(_));
    kept.then_some(())
        .ok_or_else(|| format!("{answer:?}").into())
}

async fn values(page: &mut Window) -> Result<Values, Box<dyn std::error::Error>> {
    let copy = copy_for(page).await?.records;
    let its = |one: &&AccountRecord| one.key == AccountRecordKey::PageValues;
    let bytes = copy.iter().find(its).and_then(|one| one.bytes.as_ref());
    Ok(bincode2::deserialize(bytes.ok_or("no page values")?)?)
}

/// The list the agent has once the browser gave its own, without the account. `changed`: a window
/// changed the agent's list after the browser last had a copy of it.
async fn after_the_removal(changed: bool) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let held = held::<true>().await?;
    let mut page = Window::open(held.agent).await?;
    page.sign_in(held.server, &held.name, &password_offer())
        .await??;
    let request = InternalServiceRequest::SetAccountPreferences {
        request_id: Uuid::new_v4(),
        cid: held.cid,
        preferences: Box::new(AccountPreferences::UI_DEFAULTS),
    };
    let _set = asks(&mut page, request).await?;
    let with = format!(r#"{{"sessions":[{{"username":"{}"}}]}}"#, held.name);
    keeps(&mut page, &with).await?;
    // Lent to a page signed in to every account that is here.
    let mut theirs = values(&mut page).await?;
    page.disconnect(held.cid).await?;
    let own = format!("agent_account_preferences_{}", held.cid);
    assert!(theirs.remove(&own).is_some(), "{:?}", theirs.keys());
    let _with = theirs.insert(LIST.into(), br#"{"sessions":[]}"#.to_vec());
    if changed {
        keeps(&mut page, r#"{"sessions":[{"username":"another"}]}"#).await?;
    }
    was_away(&held.store)?;

    let of = |key, seq, bytes| AccountRecord {
        key,
        generation: RecordGeneration {
            lease: now_ms(),
            seq,
        },
        bytes,
    };
    let gone = of(AccountRecordKey::Account { cid: held.cid }, 1, None);
    let list = Some(bincode2::serialize(&theirs)?);
    let given = vec![gone, of(AccountRecordKey::PageValues, 2, list)];
    let note = held.note();
    let settled = handed_over(&mut page, given, vec![note.clone()]).await?;
    assert_eq!(settled, [settles(&note)]);
    let mut here = values(&mut page).await?;
    assert!(!here.contains_key(&own));
    here.remove(LIST).ok_or_else(|| "no list".into())
}

#[tokio::test(flavor = "multi_thread")]
async fn the_browsers_list_without_it_is_taken() -> Done {
    assert_eq!(after_the_removal(false).await?, br#"{"sessions":[]}"#);
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn what_a_window_changed_here_meanwhile_stays() -> Done {
    let another = br#"{"sessions":[{"username":"another"}]}"#;
    assert_eq!(after_the_removal(true).await?, another);
    Ok(())
}
