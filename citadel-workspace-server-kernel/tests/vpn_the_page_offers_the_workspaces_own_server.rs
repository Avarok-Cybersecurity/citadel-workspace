//! The workspace's own server chosen on a member's page (docs/plans/vpn/07 §7.8), end to end: the
//! production server with its `[vpn_exit]`, a person's agent and window, and the shipped helper's
//! service over a recorded machine.
//!
//! 1. The page is offered the server under the name its operator gave it, as one of the
//!    workspace's, and refuses it until the workspace was agreed to.
//! 2. Agreed to and chosen, it connects, straight, and the machine's traffic leaves by the server.
//! 3. Off and on again: served again each time.
//! 4. The admin makes the member a guest: the tunnel ends, NotForYou. Made a member again, the same
//!    choice connects.
//!
//! Controls: leave the server's own offer out of what the session holds
//! (vpn/advertised_watch.rs) -> step 1; look for its path among the peers' (vpn/tunnel/paths.rs) ->
//! step 2.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`). There vpn-full-tunnel.yml runs the shipped helper instead.
#![cfg(all(feature = "vpn", target_os = "macos"))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service_test_common::stored_agent::register_from_store;
use citadel_internal_service_types::vpn::{
    VpnAction, VpnCarrier, VpnFailureReason, VpnServerChoice, VpnServerSource, VpnState,
    VpnStopReason, VpnView,
};
use citadel_internal_service_types::{
    InternalServiceRequest as Request, InternalServiceResponse as Response, VpnSettings,
};
use citadel_workspace_types::roles::{GUEST_ROLE_ID, MEMBER_ROLE_ID};
use std::time::Duration;
use tokio::time::timeout;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::admin::{ask, Ask};
use vpn_workspace_exit_support::member_machine::helper;
use vpn_workspace_exit_support::outage::leaves_by_the_exit;
use vpn_workspace_exit_support::own_server::{own_server, LABEL, OWN_SERVER};
use vpn_workspace_exit_support::password;
use vpn_workspace_exit_support::person::{nobody_signed_in, signs_in, Person};

const ADMIN: &str = common::test_user!("olive2o");
const MEMBER: &str = common::test_user!("mia2o");

/// The page's view once it is as `wanted`.
async fn page(person: &mut Person, what: &str, wanted: impl Fn(&VpnView) -> bool) -> VpnView {
    let cid = person.cid;
    let mut last = None;
    let looked = async {
        loop {
            let get = |request_id| Request::GetVpnSettings { request_id, cid };
            let view = person.vpn(get).await;
            if wanted(&view) {
                return view;
            }
            last = Some((view.status.state, view.offered.len()));
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    let looked = timeout(WITHIN, looked).await.ok();
    looked.unwrap_or_else(|| {
        panic!("the page never showed it: {what}; last, with its offers: {last:?}")
    })
}

fn through_its_own_server(enabled: bool) -> VpnSettings {
    VpnSettings {
        enabled,
        server: VpnServerChoice::WorkspaceServer { cid: OWN_SERVER },
        ..VpnSettings::unchosen()
    }
}

async fn switch(person: &mut Person, on: bool) {
    let (cid, settings) = (person.cid, through_its_own_server(on));
    let set = |request_id| Request::SetVpnSettings {
        request_id,
        cid,
        settings,
    };
    person.vpn(set).await;
    let state = if on {
        VpnState::Connected
    } else {
        VpnState::Off
    };
    let named = format!("{state:?}");
    page(person, &named, |view| view.status.state == state).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_chooses_its_own_server_on_the_page_and_is_served_again_after_it_was_let_go() {
    citadel_logging::setup_log();
    let server = own_server(ADMIN).await;
    let (store, helper) = (tempfile::tempdir().unwrap(), helper());
    register_from_store(store.path(), server.addr, MEMBER, password(MEMBER))
        .await
        .unwrap();
    let mut person = nobody_signed_in(store.path(), helper.socket.clone()).await;
    signs_in(&mut person, server.addr, MEMBER).await;
    let cid = person.cid;

    // 1. Offered, and not before the workspace was agreed to.
    let view = page(&mut person, "offered", |view| !view.offered.is_empty()).await;
    let [row] = &view.offered[..] else {
        panic!("one server alone: {:?}", view.offered);
    };
    assert_eq!((row.cid, row.label.as_str()), (OWN_SERVER, LABEL));
    assert_eq!(row.source, VpnServerSource::Workspace);
    person.asks(Request::SetVpnSettings {
        request_id: uuid::Uuid::new_v4(),
        cid,
        settings: through_its_own_server(true),
    });
    let refused = |response| match response {
        Response::VpnSettingsFailure(why) => Some(why.reason),
        _ => None,
    };
    assert_eq!(person.answer(refused).await, VpnFailureReason::NoConsent);

    // 2. Agreed to.
    let agree = |request_id| Request::VpnAct {
        request_id,
        cid,
        action: VpnAction::AgreeWorkspace,
    };
    person.vpn(agree).await;
    switch(&mut person, true).await;
    let view = page(&mut person, "its path", |view| view.status.live.is_some()).await;
    assert_eq!(view.status.server, Some(OWN_SERVER));
    let live = view.status.live.expect("looked for");
    assert_eq!(live.carrier, Some(VpnCarrier::Direct));
    leaves_by_the_exit(&helper, &server.egress).await;

    // 3. Again and again.
    for _ in 0..3 {
        switch(&mut person, false).await;
        switch(&mut person, true).await;
        leaves_by_the_exit(&helper, &server.egress).await;
    }

    // 4. Not allowed any more, and allowed again.
    ask(&server.admin, Ask::Role(MEMBER, GUEST_ROLE_ID)).await;
    let ended = VpnState::Stopped(VpnStopReason::NotForYou);
    page(&mut person, "ended", |view| view.status.state == ended).await;
    switch(&mut person, false).await;
    // The offer goes a moment after the tunnel: until it did, one seen is not the new one.
    page(&mut person, "withdrawn", |view| view.offered.is_empty()).await;
    ask(&server.admin, Ask::Role(MEMBER, MEMBER_ROLE_ID)).await;
    let back = |view: &VpnView| !view.offered.is_empty();
    page(&mut person, "offered again", back).await;
    switch(&mut person, true).await;
    leaves_by_the_exit(&helper, &server.egress).await;
}
