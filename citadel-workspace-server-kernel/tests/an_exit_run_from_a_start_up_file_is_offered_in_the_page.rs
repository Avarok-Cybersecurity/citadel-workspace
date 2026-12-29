//! The whole way a workspace's VPN server reaches a member: an agent run from a start-up file as an
//! exit signs in, takes its tunnel device and firewall, and says so; the admin advertises it; a
//! member who signed up in the page is offered it. Neither account does anything by hand.
#![cfg(all(feature = "vpn", target_os = "linux"))]

mod vpn_members;

use citadel_internal_service::vpn_startup::{parse, Then, UnattendedVpn};
use citadel_internal_service_test_common::stored_agent::StoredAgent as Agent;
use citadel_internal_service_test_common::unattended::{agent, password};
use citadel_sdk::vpn::MachineExit;
use common::production_server::{
    pinned_identity_toml, sign_in_dir, start_native_server_with_identity, TEST_CANONICAL_DOMAIN,
};
use std::error::Error;
use std::sync::Arc;
use vpn_members::admin::advertising;
use vpn_members::agents::sign_up;
use vpn_members::*;

const ADMIN: &str = common::test_user!("olive7v");
const EXIT_USER: &str = common::test_user!("xavier7v");

/// The device the machine's default route leaves by.
fn uplink() -> Result<String, Box<dyn Error>> {
    let routes = std::fs::read_to_string("/proc/net/route")?;
    let device = routes
        .lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>())
        .find(|fields| fields.get(1) == Some(&"00000000"))
        .and_then(|fields| fields.first().map(ToString::to_string));
    device.ok_or_else(|| "this machine has no default route".into())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs root and nftables: the exit makes its device and its rules"]
async fn a_start_up_files_exit_is_offered_to_a_member_who_signed_up_in_the_page(
) -> Result<(), Box<dyn Error>> {
    citadel_logging::setup_log();
    let identity = pinned_identity_toml(&sign_in_dir(), TEST_CANONICAL_DOMAIN, "allow_legacy");
    let server =
        start_native_server_with_identity("allow_first_connect_admin = true\n", &identity).await;
    let chosen = advertising(server, ADMIN, cid_of(EXIT_USER)).await?;

    let file = include_str!("../../deploy/turn/test/vpn-proof-startup-exit.toml")
        .replace("ens3", &uplink()?);
    let mut startup = parse(&file)?;
    startup.account.server = server.to_string();
    startup.account.username = EXIT_USER.to_string();
    let file = UnattendedVpn {
        startup,
        password: password(EXIT_USER),
        egress: Arc::new(MachineExit),
        then: Then::Run,
        ended: Arc::new(|ended| panic!("the exit's run ended: {ended:?}")),
    };
    let exit_store = tempfile::tempdir()?;
    let (_, _exit, _exit_running) =
        agent(exit_store.path(), |agent| agent.with_vpn_startup(file)).await?;
    tokio::time::timeout(WITHIN, chosen).await??;

    let store = tempfile::tempdir()?;
    let (window, _service, _running) =
        agent(store.path(), Agent::with_lists_from_uncertified_servers).await?;
    let mut page = sign_up(window, server, "mia7v").await?;
    assert_eq!(page.offered(WITHIN).await?, vec![cid_of(EXIT_USER)]);
    Ok(())
}
