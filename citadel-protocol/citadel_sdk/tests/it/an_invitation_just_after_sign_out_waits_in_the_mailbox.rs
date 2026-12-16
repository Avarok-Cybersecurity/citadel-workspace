#![cfg(not(target_family = "wasm"))]
//! An invitation sent just after its invitee signed out waits for them, as one sent later does.
//!
//! The invitee's client reports itself signed out when the server's FINAL arrives, and the server
//! keeps the session in its map until the session's tasks end. An invitation sent in between was
//! sent to that session, which nobody reads, and counted as delivered: it was never mailed, and
//! the invitee did not hear of it at the next sign-in.
//!
//! ```text
//! O and I befriend; I signs out, its server session held after the FINAL
//! O creates a group inviting I; the hold is let go; I signs in and its login carries the invitation
//! ```
//!
//! Control: route to a session that is disconnecting (citadel_proto session_manager.rs
//! `signed_in`) -> the login carries no mail.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::group::*;
    use crate::common::group_relay::*;
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Barrier;
    use citadel_proto::test_hooks::hold_signed_out_session;
    use citadel_sdk::prelude::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use uuid::Uuid;

    /// Whether the next login's mail carries an invitation from `owner`.
    async fn invited_by(events: &mut Events, owner: u64) -> bool {
        tokio::time::timeout(REJOIN_DEADLINE, async {
            loop {
                match events.recv().await {
                    Some(NodeResult::MailboxDelivery(delivery)) => {
                        let MailboxTransfer::Signals(signals) = delivery.items;
                        return signals.iter().any(|signal| {
                            matches!(
                                signal,
                                PeerSignal::BroadcastConnected {
                                    group_broadcast: GroupBroadcast::Invitation { sender, .. },
                                    ..
                                } if *sender == owner
                            )
                        });
                    }
                    Some(_) => continue,
                    None => panic!("the invitee's events ended"),
                }
            }
        })
        .await
        .unwrap_or(false)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_invitation_sent_as_its_invitee_signs_out_is_mailed() {
        citadel_logging::setup_log();
        citadel_sdk::test_common::TestBarrier::setup(2);
        let (server, addr, _server_remote) = probed_server();
        let owner_name = format!("iso_{}", &Uuid::new_v4().to_string()[..8]);
        let invitee_name = format!("isi_{}", &Uuid::new_v4().to_string()[..8]);
        let signed_out = Arc::new(Barrier::new(2));
        let invited = Arc::new(Barrier::new(2));
        let owner_cid = Arc::new(std::sync::OnceLock::new());
        let carried = Arc::new(AtomicBool::new(false));

        let owner = {
            let (me, peer) = (owner_name.clone(), invitee_name.clone());
            let (signed_out, invited, owner_cid) =
                (signed_out.clone(), invited.clone(), owner_cid.clone());
            GroupTestKernel::new(
                move |remote: NodeRemote<StackedRatchet>, _events: Events| async move {
                    let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
                    let _ = owner_cid.set(conn.cid);
                    signed_out.wait().await;
                    let channel = conn
                        .create_group_with_options(
                            Some(vec![UserIdentifier::from(peer)]),
                            MessageGroupOptions::default(),
                        )
                        .await?;
                    invited.wait().await;
                    invited.wait().await;
                    drop(channel);
                    conn.shutdown_kernel().await
                },
            )
        };

        let invitee = {
            let (me, peer) = (invitee_name.clone(), owner_name.clone());
            let (signed_out, invited, owner_cid, carried) = (
                signed_out.clone(),
                invited.clone(),
                owner_cid.clone(),
                carried.clone(),
            );
            GroupTestKernel::new(
                move |remote: NodeRemote<StackedRatchet>, mut events: Events| async move {
                    let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
                    let ending = hold_signed_out_session(conn.cid);
                    conn.disconnect().await?;
                    signed_out.wait().await;
                    invited.wait().await;
                    drop(ending);
                    let owner = *owner_cid.get().expect("the owner befriended first");
                    let back = reconnect(&remote, &me).await?;
                    carried.store(invited_by(&mut events, owner).await, Ordering::SeqCst);
                    invited.wait().await;
                    back.shutdown_kernel().await
                },
            )
        };

        run_pair(server, client_node(owner), client_node(invitee)).await;
        assert!(
            carried.load(Ordering::SeqCst),
            "the invitee's login carried no invitation"
        );
    }
}
