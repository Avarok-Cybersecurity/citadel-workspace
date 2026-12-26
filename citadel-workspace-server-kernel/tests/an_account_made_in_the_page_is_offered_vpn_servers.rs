//! A member who signs up in the page (`Register`, no identity and no fingerprint) is offered the
//! VPN servers the workspace's admin chose. The list is signed with the server's identity key;
//! the agent takes the key the server's `Hello` carries only when its digest is the id the
//! server named in the session's own sign-in answer.
#![cfg(feature = "vpn")]

mod vpn_members;

use citadel_internal_service_test_common::unattended::agent;
use citadel_internal_service_test_common::TestService as Agent;
use citadel_sdk::citadel_negotiation::VpnRoles;
use citadel_sdk::prelude::*;
use citadel_user::account_signing_key::AccountSigningKey;
use citadel_user::device_cert::RevocationList;
use citadel_workspace_types::workspace_vpn::{VpnAdvertisePolicy, WorkspaceVpnRequest as Req};
use common::production_server::{
    pinned_identity_toml, sign_in_dir, start_native_server_with_identity, TEST_CANONICAL_DOMAIN,
};
use std::error::Error;
use std::net::SocketAddr;
use vpn_members::agents::{sign_in, sign_up};
use vpn_members::*;

const ADMIN: &str = common::test_user!("olive6v");
const EXIT_USER: &str = common::test_user!("xavier6v");

/// A server whose admin advertises `EXIT_USER`, a member saying it is a VPN server.
async fn server_advertising_an_exit(
    registration_names: &str,
) -> Result<SocketAddr, Box<dyn Error>> {
    let identity = pinned_identity_toml(&sign_in_dir(), TEST_CANONICAL_DOMAIN, registration_names);
    let addr =
        start_native_server_with_identity("allow_first_connect_admin = true\n", &identity).await;
    let (chosen_tx, chosen) = tokio::sync::oneshot::channel();
    member(
        addr,
        ADMIN,
        hello(VpnRoles::OFF, None),
        move |_conn, _lane, mut tx, mut rx| async move {
            member(
                addr,
                EXIT_USER,
                hello(EXIT, Some("Frankfurt")),
                |conn, lane, tx, rx| async move {
                    let _open = (lane, tx, rx);
                    let id = AccountSigningKey::from_seed([6; 32]);
                    let list = RevocationList::issue(&id, 1, Vec::new()).expect("list");
                    conn.publish_revocations(id.public_key(), list).await?;
                    stay().await
                },
            );
            candidates_until(&mut tx, &mut rx, |rows| {
                rows.iter().any(|row| row.cid == cid_of(EXIT_USER))
            })
            .await?;
            let policy = VpnAdvertisePolicy {
                advertised: vec![cid_of(EXIT_USER)],
                allow_citadel_relays: false,
            };
            policy_answer(&mut tx, &mut rx, Req::SetPolicy { policy }).await?;
            let _ = chosen_tx.send(());
            stay().await
        },
    );
    tokio::time::timeout(WITHIN, chosen).await??;
    Ok(addr)
}

/// As on a hosted workspace, whose accounts are bare names; and again at the next sign-in, which
/// is all an account made before this one's agent does.
#[tokio::test(flavor = "multi_thread")]
async fn a_bare_name_signed_up_in_the_page_is_offered_the_admins_server(
) -> Result<(), Box<dyn Error>> {
    citadel_logging::setup_log();
    let server = server_advertising_an_exit("allow_legacy").await?;
    let store = tempfile::tempdir()?;
    let (agent, _service, _running) =
        agent(store.path(), Agent::with_lists_from_uncertified_servers).await?;
    let mut page = sign_up(agent, server, "mia6v").await?;
    assert_eq!(page.offered(WITHIN).await?, vec![cid_of(EXIT_USER)]);
    page.sign_out().await?;
    let mut again = sign_in(agent, server, "mia6v").await?;
    assert_eq!(again.offered(WITHIN).await?, vec![cid_of(EXIT_USER)]);
    Ok(())
}

/// As on a self-hosted workspace that asks for `handle@domain` names: such an account may be an
/// identity's, so what offers it the servers is that this agent made it by a plain sign-up.
#[tokio::test(flavor = "multi_thread")]
async fn a_canonical_name_signed_up_in_the_page_is_offered_the_admins_server(
) -> Result<(), Box<dyn Error>> {
    citadel_logging::setup_log();
    let server = server_advertising_an_exit("require_canonical").await?;
    let store = tempfile::tempdir()?;
    let (agent, _service, _running) =
        agent(store.path(), Agent::with_lists_from_uncertified_servers).await?;
    let username = format!("nora6v@{TEST_CANONICAL_DOMAIN}");
    let mut page = sign_up(agent, server, &username).await?;
    assert_eq!(page.offered(WITHIN).await?, vec![cid_of(EXIT_USER)]);
    Ok(())
}
