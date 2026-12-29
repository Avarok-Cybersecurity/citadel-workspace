//! The VPN switch outside the page, end to end: the production server as its own process, two real
//! agents, and a recorded machine in place of the operating system. One click turns the VPN on with
//! what the account has, the page shows it, and one click turns it off.
//!
//! Controls, each seen red: say nothing where no server may be picked (vpn/tray/mod.rs, `turn`) ->
//! step 1; answer a click without saving what it chose (the end of `turn`) -> step 2.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`).
#![cfg(all(feature = "vpn", target_os = "macos"))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::SERVER_RECONNECT;
use citadel_internal_service_types::vpn::{VpnAction, VpnState, VpnView};
use citadel_internal_service_types::{InternalServiceRequest as Ask, TrayVpnAction};
use std::time::Duration;
use tokio::time::timeout;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::outage::{leaves_by_the_exit, Ground, Names};
use vpn_workspace_exit_support::person::{nobody_signed_in, signed_in, Person};

const NAMES: Names = Names {
    admin: common::test_user!("olive4t"),
    exit: common::test_user!("xavier4t"),
    member: common::test_user!("mia4t"),
};

async fn page(person: &mut Person) -> VpnView {
    let cid = person.cid;
    let get = |request_id| Ask::GetVpnSettings { request_id, cid };
    person.vpn(get).await
}

/// The switch says `line`.
async fn says(person: &mut Person, line: &str) {
    let said = async {
        while person.tray(None).await.line != line {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    let said = timeout(WITHIN, said).await;
    said.unwrap_or_else(|_| panic!("the switch never said {line:?}"));
}

#[tokio::test(flavor = "multi_thread")]
async fn one_click_turns_the_vpn_on_as_the_page_would_and_one_turns_it_off() {
    citadel_logging::setup_log();
    let ground = Ground::ready(&NAMES, SERVER_RECONNECT).await;
    let mut person = signed_in(&ground, &NAMES).await;
    let offered = async {
        loop {
            if let [row] = &page(&mut person).await.offered[..] {
                return row.label.clone();
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    };
    let label = timeout(WITHIN, offered).await.expect("offered");

    // 1. Nobody agreed to the workspace's servers yet: a click says so, and nothing is saved.
    let no = person.tray(Some(true)).await;
    assert!(no.refused.is_some() && !no.on, "{no:?}");
    assert_eq!(no.action, Some(TrayVpnAction::OpenWorkspaces));
    assert!(!page(&mut person).await.settings.enabled);

    // 2. After that once, a click is enough.
    let cid = person.cid;
    let action = VpnAction::AgreeWorkspace;
    let agree = |request_id| Ask::VpnAct {
        request_id,
        cid,
        action,
    };
    person.vpn(agree).await;
    let clicked = person.tray(Some(true)).await;
    assert!(clicked.on && clicked.refused.is_none(), "{clicked:?}");
    says(&mut person, &format!("On, through {label}")).await;
    leaves_by_the_exit(&ground.helper, &ground.egress).await;
    let shown = page(&mut person).await;
    assert!(shown.settings.enabled && shown.status.state == VpnState::Connected);

    // 3. Off, on the page too.
    let clicked = person.tray(Some(false)).await;
    assert!(!clicked.on, "{clicked:?}");
    says(&mut person, "Off").await;
    assert!(!page(&mut person).await.settings.enabled);
}

#[tokio::test(flavor = "multi_thread")]
async fn with_nobody_signed_in_a_click_says_to_sign_in() {
    let store = tempfile::tempdir().unwrap();
    let helper = vpn_workspace_exit_support::member_machine::helper();
    let mut person = nobody_signed_in(store.path(), helper.socket.clone()).await;
    let shown = person.tray(None).await;
    assert!(
        shown.available && !shown.can_switch && !shown.on,
        "{shown:?}"
    );
    assert!(person.tray(Some(true)).await.refused.is_some());
}
