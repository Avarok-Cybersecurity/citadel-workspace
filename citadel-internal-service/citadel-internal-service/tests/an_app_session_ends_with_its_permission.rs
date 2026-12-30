//! An app's session lasts as long as the workspace server allows it, whoever is looking: taken
//! back with the app's pane shut, or while the member's link is down, the app's account is
//! signed out. And a member who signs out and in again and opens the app at once has it.
//!
//! Controls, each applied, seen red and reverted:
//! - leave the watch out of `GrantReader::on_server_frame` → red at "taken back".
//! - leave it out of `GrantReader::link_up` → red at "taken back unheard".

use crate::an_app_session_reconnects_under_its_cid::{
    answered, echoed, next_state, open, APP_DOMAIN, INSTALL,
};
use crate::app::{spawn_agent, spawn_behind_front, CHANGED};
use crate::handover::shows::asks;
use crate::identity::{create_identity, UNLOCK};
use crate::support;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    app_session_reason, InternalServiceRequest, InternalServiceResponse, SessionStatus,
};
use common::pq::{username, PASSWORD};
use common::pq_accounts::password_offer;
use common::pq_window::Window;
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

#[tokio::test(flavor = "multi_thread")]
async fn an_app_session_ends_with_its_permission() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (mut app, _) = spawn_behind_front([51; 32], APP_DOMAIN).await?;
    let (members, cut) = spawn_behind_front([52; 32], "members.synchronized.invalid").await?;
    let allowed = vec![app.domain.clone()];
    members.grants.send_replace(allowed.clone());
    let store = support::temp_store();
    let agent = spawn_agent(&app, &store).await?;
    let mut page = Window::open(agent).await?;
    create_identity(&mut page.sink, &mut page.stream).await?;
    let at = tokio::net::lookup_host(&members.dial)
        .await?
        .next()
        .ok_or("the member server has no address")?;
    let name = username("withdrawn");
    let _registered = page.register(at, &name, PASSWORD).await??;
    let cid = page.sign_in(at, &name, &password_offer()).await??;
    let unlock = InternalServiceRequest::IdentityUnlock {
        request_id: Uuid::new_v4(),
        unlock_password: UNLOCK.into(),
        for_account: Some(cid),
    };
    let linked = asks(&mut page, unlock).await?;
    let is_open = matches!(linked, InternalServiceResponse::IdentitySuccess(_));
    assert!(is_open, "{linked:?}");

    macro_rules! opens {
        () => {
            open(&mut page.sink, &mut page.stream, cid, &name, &app.domain).await?
        };
    }
    // The windows hear why, and the app's server sees the account go.
    macro_rules! ends {
        ($session:expr, $what:expr) => {
            let last = next_state(&mut page.stream, $session)
                .await
                .map_err(|why| format!("{}: {why}", $what))?;
            let ungranted = SessionStatus::Closed {
                reason: app_session_reason::UNGRANTED.to_string(),
            };
            assert_eq!(last.state, ungranted, "{}", $what);
            tokio::time::timeout(Duration::from_secs(20), app.ended.changed())
                .await
                .map_err(|_| format!("{}: still signed in", $what))??;
            assert_eq!(opens!().err().as_deref(), Some("ungranted"));
        };
    }

    // The change has reached the agent once it has reached the window.
    macro_rules! allows {
        () => {
            members.grants.send_replace(allowed.clone());
            support::expect(&mut page.stream, |r| match r {
                InternalServiceResponse::MessageNotification(m) => {
                    (m.cid == cid && m.message == CHANGED).then_some(())
                }
                _ => None,
            })
            .await?;
        };
    }

    let opened = opens!()?;
    let request_id = Uuid::new_v4();
    page.send(InternalServiceRequest::AppSessionClose {
        request_id,
        cid,
        install_id: INSTALL.to_string(),
        session: opened.session,
    })
    .await?;
    let _closed = answered(&mut page.stream, request_id).await??;
    members.grants.send_replace(Vec::new());
    ends!(opened.session, "taken back");

    allows!();
    let opened = opens!()?;
    // Told to nobody, as a change made while the link is down.
    members.grants.send_if_modified(|grants| {
        grants.clear();
        false
    });
    cut.send_modify(|n| *n += 1);
    ends!(opened.session, "taken back unheard");

    allows!();
    let before = opens!()?;
    page.disconnect(cid).await?;
    let again = page.sign_in(at, &name, &password_offer()).await??;
    assert_eq!(again, cid);
    let after = opens!()?;
    assert_ne!(after.session, before.session);
    assert_eq!(after.server_cid, before.server_cid, "the same account");
    echoed(
        &mut page.sink,
        &mut page.stream,
        cid,
        after.session,
        b"at once",
    )
    .await?;
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}
