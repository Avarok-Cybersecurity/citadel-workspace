//! The workspace server learns which members are VPN servers from each member's own `Hello` on
//! its client-server lane, and sends members holding `UseVpn` the list the admin chose, signed
//! with its identity key (docs/plans/vpn/03-roles-and-capabilities.md §3.4). End to end against
//! the production server: the lane opens in the connection handler, which no kernel test reaches.
//!
//! Control: drop `issuer::open_lane` from the ConnectSuccess handler → no candidate ever appears
//! and the test times out (run: it panics at the deadline).
#![cfg(feature = "vpn")]

mod vpn_members;

use citadel_sdk::citadel_negotiation::VpnRoles;
use citadel_sdk::prelude::*;
use citadel_sdk::vpn::citadel_vpn::{accept_list, VpnHelloBody};
use citadel_user::account_signing_key::AccountSigningKey;
use citadel_user::device_cert::RevocationList;
use citadel_workspace_types::roles::{GUEST_ROLE_ID, MEMBER_ROLE_ID};
use citadel_workspace_types::workspace_vpn::{VpnAdvertisePolicy, WorkspaceVpnRequest as Req};
use common::production_server::{
    identity_key_of, sign_in_dir, start_native_server_with_identity, test_identity_toml,
};
use vpn_members::*;

#[tokio::test(flavor = "multi_thread")]
async fn a_member_is_a_vpn_server_only_when_its_own_hello_says_so_and_members_get_the_signed_list()
{
    citadel_logging::setup_log();
    const ADMIN: &str = common::test_user!("olive4v");
    const EXIT_USER: &str = common::test_user!("xavier4v");
    const RELAY_USER: &str = common::test_user!("rhea4v");
    const MEMBER: &str = common::test_user!("mia4v");
    let identity = test_identity_toml(&sign_in_dir());
    let server_pk = identity_key_of(&identity);
    let addr =
        start_native_server_with_identity("allow_first_connect_admin = true\n", &identity).await;
    let (done_tx, done_rx) = tokio::sync::oneshot::channel();
    member(
        addr,
        ADMIN,
        hello(VpnRoles::OFF, None),
        move |_conn, _lane, mut tx, mut rx| async move {
            // The exit publishes the identity a peer key exchange will prove.
            member(
                addr,
                EXIT_USER,
                hello(EXIT, Some("Frankfurt")),
                |conn, lane, tx, rx| async move {
                    let _open = (lane, tx, rx);
                    let id = AccountSigningKey::from_seed([4; 32]);
                    let list = RevocationList::issue(&id, 1, Vec::new()).expect("list");
                    conn.publish_revocations(id.public_key(), list).await?;
                    stay().await
                },
            );
            member(
                addr,
                RELAY_USER,
                hello(RELAY, Some("not a server")),
                |_, lane, tx, rx| async move {
                    let _open = (lane, tx, rx);
                    stay().await
                },
            );
            let rows = candidates_until(&mut tx, &mut rx, |rows| {
                rows.iter().any(|r| r.cid == cid_of(EXIT_USER))
            })
            .await?;
            assert_eq!(rows.len(), 1, "the relay is not a candidate: {rows:?}");
            assert_eq!(
                (rows[0].label.as_str(), rows[0].online),
                ("Frankfurt", true)
            );

            let chosen = VpnAdvertisePolicy {
                advertised: vec![cid_of(EXIT_USER)],
                allow_citadel_relays: false,
            };
            let (saved, _) = policy_answer(
                &mut tx,
                &mut rx,
                Req::SetPolicy {
                    policy: chosen.clone(),
                },
            )
            .await?;
            assert_eq!(saved, chosen);

            member(
                addr,
                MEMBER,
                hello(VpnRoles::OFF, None),
                move |_conn, lane, tx, rx| async move {
                    let _open = (tx, rx);
                    let workspace = citadel_identity::server_id(&server_pk);
                    let accept = |body: &VpnHelloBody| {
                        let signed = body.advertised.as_ref()?;
                        let now_ms = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .ok()?
                            .as_millis() as u64;
                        accept_list(signed, workspace, None, now_ms, |bytes, sig| {
                            citadel_identity::verify_vpn_list(&server_pk, bytes, sig).is_ok()
                        })
                        .ok()
                    };
                    let list = list_naming(&lane, cid_of(EXIT_USER), accept).await?;
                    let id = AccountSigningKey::from_seed([4; 32]);
                    let pk = citadel_identity::MlDsa65Pk::from_bytes(&id.public_key()).expect("pk");
                    assert_eq!(
                        list.entries[0].identity_fingerprint,
                        citadel_identity::server_id(&pk)
                    );
                    assert_eq!(list.entries[0].roles, EXIT.bits().0);
                    let _ = done_tx.send(());
                    stay().await
                },
            );
            stay().await
        },
    );
    tokio::time::timeout(WITHIN, done_rx)
        .await
        .expect("the member verified the list in time")
        .expect("sent");
}

/// A member whose role loses `UseVpn` is sent a `Hello` without the list, and one with it again
/// when the role gives it back. Control: drop the reissue from `process_entry` → the member
/// never hears the list withdrawn and the test times out.
#[tokio::test(flavor = "multi_thread")]
async fn a_member_who_loses_use_vpn_is_sent_no_list_and_one_who_regains_it_is_sent_it() {
    citadel_logging::setup_log();
    const ADMIN: &str = common::test_user!("olive5v");
    const MEMBER: &str = common::test_user!("mia5v");
    let identity = test_identity_toml(&sign_in_dir());
    let addr =
        start_native_server_with_identity("allow_first_connect_admin = true\n", &identity).await;
    let (seen_tx, mut seen_rx) = tokio::sync::mpsc::unbounded_channel::<bool>();
    let (done_tx, done_rx) = tokio::sync::oneshot::channel();
    member(
        addr,
        ADMIN,
        hello(VpnRoles::OFF, None),
        move |_conn, _lane, mut tx, mut rx| async move {
            member(
                addr,
                MEMBER,
                hello(VpnRoles::OFF, None),
                move |_conn, lane, tx, rx| async move {
                    let _open = (tx, rx);
                    let mut seen = 0;
                    for with_list in [true, false, true] {
                        seen = until_list(&lane, seen, with_list).await?;
                        let _ = seen_tx.send(with_list);
                    }
                    stay().await
                },
            );
            for (heard, role) in [(true, GUEST_ROLE_ID), (false, MEMBER_ROLE_ID)] {
                assert_eq!(seen_rx.recv().await, Some(heard));
                set_role(&mut tx, &mut rx, MEMBER, role).await?;
            }
            assert_eq!(seen_rx.recv().await, Some(true));
            let _ = done_tx.send(());
            stay().await
        },
    );
    tokio::time::timeout(WITHIN, done_rx)
        .await
        .expect("the list followed the role")
        .expect("sent");
}
