//! What opening an identity shows, on an agent that does not know whose program connects: the
//! identity, where its passphrase opened it, and no account.

use crate::handover::following::{export, TTL_MS};
use crate::handover::shows::asks;
use crate::handover::Done;
use crate::held_account::{held, lent_to};
use crate::identity::create_identity;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_types::{
    AccountRecord, AccountRecordKey, InternalServiceRequest, InternalServiceResponse,
};
use std::collections::BTreeSet;
use uuid::Uuid;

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
    let (request_id, wrong) = (Uuid::new_v4(), || "not-the-passphrase".into());
    let phrase = vec!["abandon"; 24].join(" ");
    let opening = [
        InternalServiceRequest::IdentityUnlock {
            request_id,
            unlock_password: wrong(),
        },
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
        let copy = asks(&mut page, export(Some(TTL_MS))).await?;
        let InternalServiceResponse::AccountRecordsExported(copy) = copy else {
            return Err(format!("no copy: {copy:?}").into());
        };
        let has_it = |one: &AccountRecord| one.key == AccountRecordKey::Identity;
        assert!(!copy.records.records.iter().any(has_it));
        assert_eq!(lent_to(&mut page).await?, BTreeSet::new());
    }
    Ok(())
}
