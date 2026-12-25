//! A member's exit names the accounts asking to be its peers in its `Hello` to the workspace
//! server, and the server answers in its own `Hello` (docs/plans/vpn/07 §7.10): nothing about
//! any account while the admin does not advertise the node, then a verdict for each, and again
//! when a role changes. End to end against the production server.
//!
//! Controls: drop `answer_node` from the issuer's watch → the exit's second naming is never
//! answered and the test times out; make `verdicts` ignore the policy → the first answer is not NotAdvertised.
#![cfg(feature = "vpn")]

mod vpn_members;

use citadel_sdk::citadel_negotiation::{Hello, SettingId, VpnRoles};
use citadel_sdk::prelude::*;
use citadel_sdk::vpn::citadel_vpn::{Verdicts, VpnHelloBody};
use citadel_workspace_types::roles::GUEST_ROLE_ID;
use citadel_workspace_types::workspace_vpn::{VpnAdvertisePolicy, WorkspaceVpnRequest as Req};
use common::production_server::{
    sign_in_dir, start_native_server_with_identity, test_identity_toml,
};
use std::collections::BTreeMap;
use vpn_members::*;

/// `hello` with `asks` named in its VPN body.
fn asking(hello: Hello, asks: Vec<u64>) -> Hello {
    let body = hello
        .body(SettingId::VPN)
        .and_then(|b| VpnHelloBody::decode(b).ok())
        .expect("an exit's body");
    let body = VpnHelloBody {
        asks: Some(asks),
        ..body
    };
    hello.with_body(SettingId::VPN, body.encode())
}

/// The count of the first server `Hello` after `seen` whose verdicts are `want`.
async fn until_verdicts(
    lane: &NegotiationLane<StackedRatchet>,
    mut seen: u64,
    want: &Verdicts,
) -> Result<u64, NetworkError> {
    loop {
        let (count, hello) = lane.peer_hello_after(seen).await?;
        seen = count;
        let verdicts = hello
            .body(SettingId::VPN)
            .and_then(|b| VpnHelloBody::decode(b).ok())
            .and_then(|body| body.verdicts);
        if verdicts.as_ref() == Some(want) {
            return Ok(seen);
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_exit_hears_verdicts_only_once_advertised_and_again_when_a_role_changes() {
    citadel_logging::setup_log();
    const ADMIN: &str = common::test_user!("olive6v");
    const EXIT_USER: &str = common::test_user!("xavier6v");
    const MEMBER: &str = common::test_user!("mia6v");
    const NEVER_HERE: u64 = 4242;
    let identity = test_identity_toml(&sign_in_dir());
    let addr =
        start_native_server_with_identity("allow_first_connect_admin = true\n", &identity).await;
    let (step_tx, mut step_rx) = tokio::sync::mpsc::unbounded_channel::<&'static str>();
    let (member_up_tx, member_up_rx) = tokio::sync::oneshot::channel();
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
                    let _open = (lane, tx, rx);
                    let _ = member_up_tx.send(());
                    stay().await
                },
            );
            member_up_rx.await.expect("the member connected");
            let asks = vec![cid_of(MEMBER), NEVER_HERE];
            let exit = asking(hello(EXIT, Some("Frankfurt")), asks);
            member(
                addr,
                EXIT_USER,
                exit,
                move |_conn, lane, tx, rx| async move {
                    let _open = (tx, rx);
                    let mut seen = until_verdicts(&lane, 0, &Verdicts::NotAdvertised).await?;
                    let _ = step_tx.send("not advertised");
                    for member_holds in [true, false] {
                        let each =
                            BTreeMap::from([(cid_of(MEMBER), member_holds), (NEVER_HERE, false)]);
                        seen = until_verdicts(&lane, seen, &Verdicts::Each(each)).await?;
                        let _ = step_tx.send(if member_holds { "yes" } else { "no" });
                    }
                    // Named again with the same offer: answered though what it serves is unchanged.
                    let more = vec![cid_of(MEMBER), NEVER_HERE, cid_of(ADMIN)];
                    lane.resend_hello(asking(hello(EXIT, Some("Frankfurt")), more))?;
                    let each = BTreeMap::from([
                        (cid_of(MEMBER), false),
                        (NEVER_HERE, false),
                        (cid_of(ADMIN), true),
                    ]);
                    until_verdicts(&lane, seen, &Verdicts::Each(each)).await?;
                    let _ = step_tx.send("named again");
                    stay().await
                },
            );
            assert_eq!(step_rx.recv().await, Some("not advertised"));
            let chosen = VpnAdvertisePolicy {
                advertised: vec![cid_of(EXIT_USER)],
                allow_citadel_relays: false,
            };
            policy_answer(&mut tx, &mut rx, Req::SetPolicy { policy: chosen }).await?;
            assert_eq!(step_rx.recv().await, Some("yes"));
            set_role(&mut tx, &mut rx, MEMBER, GUEST_ROLE_ID).await?;
            assert_eq!(step_rx.recv().await, Some("no"));
            assert_eq!(step_rx.recv().await, Some("named again"));
            let _ = done_tx.send(());
            stay().await
        },
    );
    tokio::time::timeout(WITHIN, done_rx)
        .await
        .expect("the exit heard each answer in time")
        .expect("sent");
}
