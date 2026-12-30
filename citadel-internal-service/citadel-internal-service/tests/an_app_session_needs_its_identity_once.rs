//! What an app session asks of its person: the identity's password once per member sign-in, not
//! once per idle lock. A member with a password account (every account the pages make) names it
//! when unlocking, and only a window signed in to it can. Afterwards the identity may lock: the
//! link is cut and comes back, the window closes and opens, and nothing is asked. Signing out
//! ends the app's session too, and the next sign-in asks again.
//!
//! `IdentityLock` stands for the idle window running out: both leave the agent holding no
//! identity (identity/unlocked.rs's own test covers the window).
//!
//! Controls, each applied, seen red and reverted:
//! - skip the `attached` check in `requests/identity`'s `unlock` → a window that never signed in
//!   ties its identity to the account; red at "a stranger names the account".
//! - take the entry out in `core::close` → red at "reopened while locked".
//! - drop `member_ended` from `cid_scoped_state.rs` → the next
//!   sign-in finds the app still signed in; red at `identity_locked`.

use crate::an_app_session_reconnects_under_its_cid::{
    answered, echoed, next_state, open, APP_DOMAIN,
};
use crate::app::{spawn_agent, spawn_behind_front, spawn_direct};
use crate::handover::shows::asks;
use crate::identity::{create_identity, UNLOCK};
use crate::support;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, SessionStatus,
};
use common::pq::{username, PASSWORD};
use common::pq_accounts::password_offer;
use common::pq_window::Window;
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

fn unlock(for_account: Option<u64>) -> InternalServiceRequest {
    InternalServiceRequest::IdentityUnlock {
        request_id: Uuid::new_v4(),
        unlock_password: UNLOCK.into(),
        for_account,
    }
}

async fn lock(page: &mut Window) -> Result<(), Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let locked = asks(page, InternalServiceRequest::IdentityLock { request_id }).await?;
    match locked {
        InternalServiceResponse::IdentitySuccess(_) => Ok(()),
        other => Err(format!("{other:?}").into()),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_app_session_needs_its_identity_once() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (app, cut) = spawn_behind_front([41; 32], APP_DOMAIN).await?;
    let members = spawn_direct([42; 32], vec![app.domain.clone()]).await?;
    let store = support::temp_store();
    let agent = spawn_agent(&app, &store).await?;
    let mut page = Window::open(agent).await?;
    create_identity(&mut page.sink, &mut page.stream).await?;
    let at = tokio::net::lookup_host(&members.dial)
        .await?
        .next()
        .ok_or("the member server has no address")?;
    let name = username("apps");
    let _registered = page.register(at, &name, PASSWORD).await??;
    let cid = page.sign_in(at, &name, &password_offer()).await??;

    macro_rules! opens {
        ($window:expr) => {
            open(
                &mut $window.sink,
                &mut $window.stream,
                cid,
                &name,
                &app.domain,
            )
            .await?
        };
    }

    // The agent holds an identity, unlocked, and nobody has said it is this account's.
    assert_eq!(opens!(page).err().as_deref(), Some("identity_not_linked"));
    lock(&mut page).await?;
    assert_eq!(opens!(page).err().as_deref(), Some("identity_not_linked"));

    // Another window of this agent, which knows the identity's password and the account's number.
    let mut stranger = Window::open(agent).await?;
    let refused = asks(&mut stranger, unlock(Some(cid))).await?;
    let is_refused = matches!(refused, InternalServiceResponse::IdentityFailure(_));
    assert!(is_refused, "a stranger names the account: {refused:?}");
    assert_eq!(opens!(stranger).err().as_deref(), Some("session"));
    assert_eq!(opens!(page).err().as_deref(), Some("identity_not_linked"));

    let linked = asks(&mut page, unlock(Some(cid))).await?;
    let is_open = matches!(linked, InternalServiceResponse::IdentitySuccess(_));
    assert!(is_open, "{linked:?}");
    let opened = opens!(page)?;
    assert_eq!(opened.state, SessionStatus::Connected);
    let (session, server_cid) = (opened.session, opened.server_cid);

    // Locked from here on: the link is cut and comes back on the account it has.
    lock(&mut page).await?;
    cut.send_modify(|n| *n += 1);
    let lost = next_state(&mut page.stream, session).await?;
    assert_eq!(lost.state, SessionStatus::Connecting);
    let back = next_state(&mut page.stream, session).await?;
    assert_eq!(
        (back.state, back.server_cid),
        (SessionStatus::Connected, server_cid)
    );
    echoed(&mut page.sink, &mut page.stream, cid, session, b"locked").await?;

    let request_id = Uuid::new_v4();
    page.send(InternalServiceRequest::AppSessionClose {
        request_id,
        cid,
        install_id: crate::an_app_session_reconnects_under_its_cid::INSTALL.to_string(),
        session,
    })
    .await?;
    let _closed = answered(&mut page.stream, request_id).await??;
    let reopened = opens!(page).map_err(|why| format!("reopened while locked: {why}"))?;
    assert_eq!(
        (reopened.session, reopened.server_cid),
        (session, server_cid)
    );
    assert_eq!(opens!(stranger).err().as_deref(), Some("session"));

    // Signed out: the app's account goes with its member, and the next sign-in asks again.
    page.disconnect(cid).await?;
    let gone = tokio::time::timeout(Duration::from_secs(20), async {
        while support::session(&mut stranger.sink, &mut stranger.stream, server_cid)
            .await
            .is_ok()
        {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    });
    gone.await.map_err(|_| "signed out with its member")?;
    let again = page.sign_in(at, &name, &password_offer()).await??;
    assert_eq!(again, cid);
    assert_eq!(opens!(page).err().as_deref(), Some("identity_locked"));

    // The account is remembered, so an unlock that names nobody is enough.
    let signed_in = app.accepted.lock().len();
    let _open = asks(&mut page, unlock(None)).await?;
    let fresh = opens!(page)?;
    assert_eq!(fresh.server_cid, server_cid, "the same account");
    assert_eq!(app.accepted.lock().len(), signed_in + 1, "a new sign-in");
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}
