//! What ended on the agent stays ended when it restarts, though a page from before an update
//! still has the session and gives it back (kernel/handover/sign_out.rs).

use crate::a_restarted_agent_is_given_its_sessions_back::{gives_back, signed_in};
use crate::an_old_page_gives_a_session_back_twice::{offer, OldPage};
use crate::handover::following::{export, import, TTL_MS};
use crate::handover::shows::{asks, shows};
use crate::handover::Done;
use crate::reconnect::Proxy;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    ConfigCommand, InternalServiceRequest, InternalServiceResponse, LeaseIntent,
};
use common::pq_window::Window;
use std::collections::BTreeSet;
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

/// Longer than a session that is taken needs to sign in (the comes-back test's, on this server).
const QUIET: Duration = Duration::from_secs(6);

fn sign_out(cid: u64) -> InternalServiceRequest {
    InternalServiceRequest::Disconnect {
        request_id: Uuid::new_v4(),
        cid,
    }
}

fn orphans(session_cid: Option<u64>) -> InternalServiceRequest {
    InternalServiceRequest::ConnectionManagement {
        request_id: Uuid::new_v4(),
        management_command: ConfigCommand::DisconnectOrphan { session_cid },
    }
}

async fn signs_out(page: &mut Window, cid: u64) -> Done {
    match asks(page, sign_out(cid)).await? {
        InternalServiceResponse::DisconnectNotification(ended) => {
            assert_eq!((ended.cid, ended.peer_cid), (cid, None));
            assert!(ended.request_id.is_some() && ended.ended_locally.is_none());
            Ok(())
        }
        other => Err(format!("not signed out: {other:?}").into()),
    }
}

async fn opened<const CHECKED: bool>() -> Result<OldPage<CHECKED>, Box<dyn Error>> {
    OldPage::open(|server| async move { Ok(server) }).await
}

/// Restarted, and given everything the browser has: nobody is signed in.
async fn stays_out<const CHECKED: bool>(old: OldPage<CHECKED>) -> Done {
    let mut old = old.restarts().await?;
    gives_back(&mut old.page, &old.browser).await?;
    let given = old.browser.standby.answer(export(None)).await;
    let Some(InternalServiceResponse::AccountRecordsExported(given)) = given else {
        return Err(format!("the browser gave nothing: {given:?}").into());
    };
    let take = LeaseIntent::TakeLease { ttl_ms: TTL_MS };
    let _all = asks(&mut old.page, import(given.records, take)).await?;
    tokio::time::sleep(QUIET).await;
    assert_eq!(signed_in(&mut old.page).await?, BTreeSet::new());
    Ok(())
}

/// The page closes, and another window asks for `request`.
async fn from_another_window(old: &mut OldPage, request: InternalServiceRequest) -> Done {
    old.page = Window::open(old.agent).await?;
    let _shown = shows(&mut old.page, &old.browser).await?;
    tokio::time::sleep(Duration::from_millis(500)).await;
    // It may say that the protocol is still ending it; there is no session of it here either way.
    let _said = asks(&mut old.page, request).await?;
    assert_eq!(signed_in(&mut old.page).await?, BTreeSet::new());
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn signed_out() -> Done {
    let mut old = opened::<false>().await?;
    signs_out(&mut old.page, old.cid).await?;
    // The page is still there, and gives it back at once too.
    gives_back(&mut old.page, &old.browser).await?;
    stays_out(old).await
}

#[tokio::test(flavor = "multi_thread")]
async fn a_previous_session_signed_out() -> Done {
    let mut old = opened::<false>().await?;
    let request = orphans(Some(old.cid));
    from_another_window(&mut old, request).await?;
    stays_out(old).await
}

#[tokio::test(flavor = "multi_thread")]
async fn every_previous_session_signed_out() -> Done {
    let mut old = opened::<false>().await?;
    from_another_window(&mut old, orphans(None)).await?;
    stays_out(old).await
}

async fn deregistered<const CHECKED: bool>() -> Done {
    let mut old = opened::<CHECKED>().await?;
    let (request_id, cid) = (Uuid::new_v4(), old.cid);
    let request = InternalServiceRequest::Deregister { request_id, cid };
    let answer = asks(&mut old.page, request).await?;
    let gone = matches!(answer, InternalServiceResponse::DeregisterSuccess(_));
    assert!(gone, "{answer:?}");
    stays_out(old).await
}

#[tokio::test(flavor = "multi_thread")]
async fn the_account_deregistered() -> Done {
    deregistered::<false>().await
}

#[tokio::test(flavor = "multi_thread")]
async fn the_account_deregistered_where_the_agent_knows_who_connects() -> Done {
    deregistered::<true>().await
}

/// Removed here alone, by an agent that restarted and was not given the session yet.
#[tokio::test(flavor = "multi_thread")]
async fn the_account_removed_from_this_device() -> Done {
    let mut old = opened::<false>().await?.restarts().await?;
    let (request_id, cid) = (Uuid::new_v4(), old.cid);
    let request = InternalServiceRequest::RemoveLocalAccount { request_id, cid };
    let answer = asks(&mut old.page, request).await?;
    let gone = matches!(
        answer,
        InternalServiceResponse::RemoveLocalAccountSuccess(_)
    );
    assert!(gone, "{answer:?}");
    stays_out(old).await
}

/// The agent is ended while the server is still being told: nothing was answered yet.
#[tokio::test(flavor = "multi_thread")]
async fn an_agent_killed_before_it_answered() -> Done {
    let (tell, told) = tokio::sync::oneshot::channel();
    let through = |server| async move {
        let proxy = Proxy::start(server).await?;
        let addr = proxy.addr;
        tell.send(proxy).map_err(|_| "nobody has the proxy")?;
        Ok(addr)
    };
    let mut old = OldPage::<false>::open(through).await?;
    let proxy = told.await?;
    proxy.stall();
    old.page.send(sign_out(old.cid)).await?;
    // Well within the time the agent gives a server that does not answer.
    tokio::time::sleep(Duration::from_secs(2)).await;
    proxy.release();
    stays_out(old).await
}

/// The end is not written down: the person is signed out all the same, and is told.
#[tokio::test(flavor = "multi_thread")]
async fn one_that_is_not_written_down_is_not_a_success() -> Done {
    let mut old = opened::<false>().await?;
    // Where the manifest is written before it takes the old one's place.
    std::fs::create_dir_all(old.store.join("handover/handover.json.tmp"))?;
    let answer = asks(&mut old.page, sign_out(old.cid)).await?;
    let InternalServiceResponse::PeerDisconnectFailure(failure) = answer else {
        return Err(format!("answered as a success: {answer:?}").into());
    };
    assert!(failure.message.contains("Signed out, but"), "{failure:?}");
    assert_eq!(signed_in(&mut old.page).await?, BTreeSet::new());
    let again = old.page.sign_in(old.server, &old.name, &offer()).await??;
    assert_eq!(again, old.cid);

    let mut other = Window::open(old.agent).await?;
    let _shown = shows(&mut other, &old.browser).await?;
    drop(std::mem::replace(&mut old.page, other));
    tokio::time::sleep(Duration::from_millis(500)).await;
    let answer = asks(&mut old.page, orphans(Some(old.cid))).await?;
    let InternalServiceResponse::ConnectionManagementFailure(failure) = answer else {
        return Err(format!("answered as a success: {answer:?}").into());
    };
    assert!(failure.error.contains("Signed out, but"), "{failure:?}");
    Ok(())
}

/// Signed out in one window and in again in another: the first one neither ends that session nor
/// puts its own in its place.
#[tokio::test(flavor = "multi_thread")]
async fn a_signed_out_window_leaves_another_windows_session_alone() -> Done {
    let mut old = opened::<false>().await?;
    signs_out(&mut old.page, old.cid).await?;
    let mut other = Window::open(old.agent).await?;
    let cids = BTreeSet::from([other.sign_in(old.server, &old.name, &offer()).await??]);

    for request in [sign_out(old.cid), orphans(Some(old.cid))] {
        let answer = asks(&mut old.page, request).await?;
        let refused = matches!(
            answer,
            InternalServiceResponse::PeerDisconnectFailure(_)
                | InternalServiceResponse::ConnectionManagementFailure(_)
        );
        assert!(refused, "{answer:?}");
    }
    gives_back(&mut old.page, &old.browser).await?;
    tokio::time::sleep(QUIET).await;
    assert_eq!(signed_in(&mut other).await?, cids);
    Ok(())
}
