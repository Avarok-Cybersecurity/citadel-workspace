#![cfg(not(target_family = "wasm"))]
//! An account waiting to enter a group is turned away by the group's owner or by itself, and by
//! nobody else: a third account's decline is refused, the entry stays, and the account waiting
//! hears nothing of it.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::group::*;
    use crate::common::group_admission::*;
    use crate::common::group_epoch::run_trio;
    use crate::common::group_relay::*;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use std::sync::{Arc, OnceLock};

    #[tokio::test(flavor = "multi_thread")]
    async fn a_third_account_does_not_decline_a_request() {
        citadel_logging::setup_log();
        let (server, addr, _remote) = probed_server();
        let at = Meeting::of(3);
        let waiting: Arc<OnceLock<u64>> = Arc::new(OnceLock::new());
        let owner = GroupTestKernel::new({
            let at = at.clone();
            move |remote, _events: Events| async move {
                let me = Account::sign_up(remote, addr, "own").await?;
                let mut channel = me.found(&at).await?;
                at.meet().await;
                at.meet().await;
                let _ = me.approve_next(&mut channel).await?;
                let _ = next_message_with_prefix(&mut channel, "in").await;
                at.meet().await;
                drop(channel);
                me.conn.shutdown_kernel().await
            }
        });
        let asker = GroupTestKernel::new({
            let (at, waiting) = (at.clone(), waiting.clone());
            move |remote, mut events: Events| async move {
                let me = Account::sign_up(remote, addr, "ask").await?;
                at.meet().await;
                me.ask_to_join(at.key(), me.cid()).await?;
                let _ = waiting.set(me.cid());
                at.meet().await;
                at.meet().await;
                let channel = loop {
                    match events.recv().await.expect("the event stream ended") {
                        NodeResult::GroupChannelCreated(opened) => break opened.channel,
                        NodeResult::GroupEvent(GroupEvent {
                            event: GroupBroadcast::DeclineMembership { .. },
                            ..
                        }) => panic!("told that it was declined"),
                        _ => continue,
                    }
                };
                channel
                    .send_message(SecBuffer::from(b"in".to_vec()))
                    .await?;
                at.meet().await;
                drop(channel);
                me.conn.shutdown_kernel().await
            }
        });
        let third = GroupTestKernel::new(move |remote, _events: Events| async move {
            let me = Account::sign_up(remote, addr, "thi").await?;
            at.meet().await;
            at.meet().await;
            let (key, target) = (at.key(), *waiting.get().expect("the asker asked"));
            let answer = me.ask(GroupBroadcast::DeclineMembership { target, key });
            let answer = answer.await?;
            assert!(
                matches!(
                    answer,
                    GroupBroadcast::DeclineMembershipResponse { success: false, .. }
                ),
                "a third account declined: {answer:?}"
            );
            at.meet().await;
            at.meet().await;
            me.conn.shutdown_kernel().await
        });
        let (owner, asker) = (client_node(owner), client_node(asker));
        run_trio(server, owner, asker, client_node(third)).await;
    }
}
