//! What opening an identity shows, on an agent that does not know whose program connects: the
//! identity, where its passphrase opened it, and no account.

use crate::handover::following::{export, TTL_MS};
use crate::handover::shows::asks;
use crate::handover::Done;
use crate::held_account::{agent, held, lent_to};
use crate::identity::{create_identity, UNLOCK};
use crate::support::temp_store;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_types::{
    AccountRecord, AccountRecordKey, InternalServiceRequest, InternalServiceResponse,
};
use std::collections::BTreeSet;
use std::error::Error;
use uuid::Uuid;

async fn has_the_identity(page: &mut Window) -> Result<bool, Box<dyn Error>> {
    let copy = asks(page, export(Some(TTL_MS))).await?;
    let InternalServiceResponse::AccountRecordsExported(copy) = copy else {
        return Err(format!("no copy: {copy:?}").into());
    };
    let has_it = |one: &AccountRecord| one.key == AccountRecordKey::Identity;
    Ok(copy.records.records.iter().any(has_it))
}

fn unlock(password: &str) -> InternalServiceRequest {
    InternalServiceRequest::IdentityUnlock {
        request_id: Uuid::new_v4(),
        unlock_password: password.into(),
        for_account: None,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_identity_of_the_callers_own_shows_no_account() -> Done {
    let held = held().await?;
    let mut page = Window::open(held.agent).await?;
    create_identity(&mut page.sink, &mut page.stream).await?;
    assert_eq!(lent_to(&mut page).await?, BTreeSet::new());
    let connect = InternalServiceRequest::ConnectIdentity {
        request_id: Uuid::new_v4(),
        cid: held.cid,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        server_password: None,
        resume_lifetime_s: None,
    };
    let answer = asks(&mut page, connect).await?;
    let refused = matches!(answer, InternalServiceResponse::ConnectFailure(_));
    assert!(refused, "{answer:?}");
    assert_eq!(lent_to(&mut page).await?, BTreeSet::new());
    Ok(())
}

/// The four other requests that open an identity, each refused: the one here is somebody else's.
#[tokio::test(flavor = "multi_thread")]
async fn an_identity_that_did_not_open_shows_nothing() -> Done {
    let held = held().await?;
    let mut owner = Window::open(held.agent).await?;
    create_identity(&mut owner.sink, &mut owner.stream).await?;
    let mut page = Window::open(held.agent).await?;
    let wrong = || "not-the-passphrase".into();
    let phrase = vec!["abandon"; 24].join(" ");
    let opening = [
        unlock("not-the-passphrase"),
        InternalServiceRequest::IdentityExport {
            request_id: Uuid::new_v4(),
            unlock_password: wrong(),
        },
        InternalServiceRequest::IdentityImport {
            request_id: Uuid::new_v4(),
            phrase: phrase.as_str().into(),
            unlock_password: wrong(),
        },
        InternalServiceRequest::IdentityCreate {
            request_id: Uuid::new_v4(),
            unlock_password: wrong(),
        },
    ];
    for request in opening {
        let answer = asks(&mut page, request).await?;
        let refused = matches!(answer, InternalServiceResponse::IdentityFailure(_));
        assert!(refused, "{answer:?}");
        assert!(!has_the_identity(&mut page).await?);
        assert_eq!(lent_to(&mut page).await?, BTreeSet::new());
    }
    Ok(())
}

/// No account is here, so nothing but the passphrase keeps the identity back.
#[tokio::test(flavor = "multi_thread")]
async fn a_wrong_passphrase_leaves_the_identity_unlent() -> Done {
    let agent = agent::<PageTcp<false>>(&temp_store()).await?;
    let mut owner = Window::open(agent).await?;
    create_identity(&mut owner.sink, &mut owner.stream).await?;
    let mut page = Window::open(agent).await?;
    let refused = asks(&mut page, unlock("not-the-passphrase")).await?;
    let is_refusal = matches!(refused, InternalServiceResponse::IdentityFailure(_));
    assert!(is_refusal, "{refused:?}");
    assert!(!has_the_identity(&mut page).await?);
    let opened = asks(&mut page, unlock(UNLOCK)).await?;
    let is_open = matches!(opened, InternalServiceResponse::IdentitySuccess(_));
    assert!(is_open, "{opened:?}");
    assert!(has_the_identity(&mut page).await?);
    Ok(())
}
