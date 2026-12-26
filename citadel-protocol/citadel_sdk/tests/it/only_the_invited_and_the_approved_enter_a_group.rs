#![cfg(not(target_family = "wasm"))]
//! An account enters a group when its owner invited it or approved its request, whatever the
//! account's own client sends; and it enters as itself.
//!
//! The clients that send what they like are driven by `test_hooks::group_join`. No account here is
//! another's contact.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::group::*;
    use crate::common::group_admission::*;
    use crate::common::group_epoch::run_trio;
    use crate::common::group_relay::*;
    use citadel_io::tokio;
    use citadel_proto::test_hooks::group_join::*;
    use citadel_sdk::prelude::*;
    use std::sync::atomic::AtomicBool;

    /// No account has this cid.
    const NOBODY: u64 = 4242;

    #[tokio::test(flavor = "multi_thread")]
    async fn an_account_does_not_approve_its_own_request() {
        citadel_logging::setup_log();
        let (server, addr, _remote) = probed_server();
        let (at, there) = (Meeting::of(2), Meeting::of(2));
        let owner = GroupTestKernel::new({
            let (at, there) = (at.clone(), there.clone());
            move |remote, _events: Events| async move {
                let me = Account::sign_up(remote, addr, "own").await?;
                let channel = me.found(&at).await?;
                at.meet().await;
                let heard = AtomicBool::new(false);
                let talk = send_until(&channel, "secret", &heard);
                tokio::select! {
                    ended = talk => ended?,
                    () = there.meet() => {}
                }
                assert_eq!(key_packages_handed_to(me.cid()), Vec::<u64>::new());
                drop(channel);
                me.conn.shutdown_kernel().await
            }
        });
        let outsider = GroupTestKernel::new(move |remote, mut events: Events| async move {
            let me = Account::sign_up(remote, addr, "out").await?;
            at.meet().await;
            let (key, target) = (at.key(), me.cid());
            let accept = GroupBroadcast::AcceptMembership { target, key };
            let unasked = me.ask(accept.clone()).await?;
            assert!(
                matches!(
                    unasked,
                    GroupBroadcast::AcceptMembershipResponse { success: false, .. }
                ),
                "accepted without being asked in: {unasked:?}"
            );
            me.ask_to_join(key, target).await?;
            takes_any_answer_as_accepted(target);
            me.send(accept).await?;
            let opened = channel_opened(&mut events).await;
            at.meet().await;
            if let Some(mut channel) = opened {
                let read = next_message_with_prefix(&mut channel, "secret").await;
                panic!(
                    "an account nobody let in read {:?}",
                    String::from_utf8_lossy(&read)
                );
            }
            there.meet().await;
            me.conn.shutdown_kernel().await
        });
        run_pair(server, client_node(owner), client_node(outsider)).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_owner_is_told_who_asks_and_its_approval_lets_them_in() {
        citadel_logging::setup_log();
        let (server, addr, _remote) = probed_server();
        let at = Meeting::of(2);
        let owner = GroupTestKernel::new({
            let at = at.clone();
            move |remote, _events: Events| async move {
                let me = Account::sign_up(remote, addr, "own").await?;
                let mut channel = me.found(&at).await?;
                assert_ne!(me.approve_next(&mut channel).await?, NOBODY);
                let _ = next_message_with_prefix(&mut channel, "in").await;
                at.meet().await;
                drop(channel);
                me.conn.shutdown_kernel().await
            }
        });
        let asker = GroupTestKernel::new(move |remote, mut events: Events| async move {
            let me = Account::sign_up(remote, addr, "ask").await?;
            at.meet().await;
            me.ask_to_join(at.key(), NOBODY).await?;
            let channel = next_group_channel(&mut events, "asker").await;
            channel
                .send_message(SecBuffer::from(b"in".to_vec()))
                .await?;
            at.meet().await;
            drop(channel);
            me.conn.shutdown_kernel().await
        });
        run_pair(server, client_node(owner), client_node(asker)).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_account_is_not_shown_a_strangers_private_groups() {
        citadel_logging::setup_log();
        let (server, addr, _remote) = probed_server();
        let at = Meeting::of(2);
        let owner = GroupTestKernel::new({
            let at = at.clone();
            move |remote, _events: Events| async move {
                let me = Account::sign_up(remote, addr, "own").await?;
                let channel = me.found(&at).await?;
                assert_eq!(me.conn.list_owned_groups().await?, vec![channel.key()]);
                at.meet().await;
                drop(channel);
                me.conn.shutdown_kernel().await
            }
        });
        let stranger = GroupTestKernel::new(move |remote, _events: Events| async move {
            let me = Account::sign_up(remote, addr, "str").await?;
            at.meet().await;
            let (owner, key) = (at.owner(), at.key());
            let shown = |cid| me.ask(GroupBroadcast::ListGroupsFor { cid });
            let hidden = format!("{:?}", shown(owner).await?);
            // An account with no groups is answered the same way.
            assert_eq!(hidden, format!("{:?}", shown(NOBODY).await?));
            me.ask_to_join(key, me.cid()).await?;
            let waiting = shown(owner).await?;
            assert!(
                matches!(&waiting, GroupBroadcast::ListResponse { groups } if *groups == vec![key]),
                "a group it waits to enter: {waiting:?}"
            );
            at.meet().await;
            me.conn.shutdown_kernel().await
        });
        run_pair(server, client_node(owner), client_node(stranger)).await;
    }

    /// Returns once `owner` was handed `count` KeyPackages.
    async fn key_packages_reach(owner: u64, count: usize) {
        let all = async {
            while key_packages_handed_to(owner).len() < count {
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        };
        let all = tokio::time::timeout(REJOIN_DEADLINE, all).await;
        all.expect("the owner was not handed every KeyPackage");
    }

    /// An approved account publishes a KeyPackage under `names`, given its own cid and that of a
    /// member already in; neither that member's place nor a place of its own is to be had by it.
    async fn publishes(names: fn(u64, u64) -> KeyPackageNames, handed: fn(u64, u64) -> Vec<u64>) {
        citadel_logging::setup_log();
        let (server, addr, _remote) = probed_server();
        let at = Meeting::of(3);
        let member_cid = std::sync::Arc::new(std::sync::OnceLock::new());
        let heard = std::sync::Arc::new(AtomicBool::new(false));
        let owner = GroupTestKernel::new({
            let (at, heard) = (at.clone(), heard.clone());
            move |remote, _events: Events| async move {
                let me = Account::sign_up(remote, addr, "own").await?;
                let mut channel = me.found(&at).await?;
                let member = me.approve_next(&mut channel).await?;
                at.meet().await;
                let approved = me.approve_next(&mut channel).await?;
                let handed = handed(member, approved);
                key_packages_reach(me.cid(), handed.len()).await;
                at.meet().await;
                at.meet().await;
                assert_eq!(
                    key_packages_handed_to(me.cid()),
                    handed,
                    "the KeyPackages the server relayed"
                );
                send_until(&channel, "still", &heard).await?;
                at.meet().await;
                drop(channel);
                me.conn.shutdown_kernel().await
            }
        });
        let member = GroupTestKernel::new({
            let (at, heard, member_cid) = (at.clone(), heard.clone(), member_cid.clone());
            move |remote, mut events: Events| async move {
                let me = Account::sign_up(remote, addr, "mem").await?;
                let _ = member_cid.set(me.cid());
                at.meet().await;
                me.ask_to_join(at.key(), me.cid()).await?;
                let mut channel = next_group_channel(&mut events, "member").await;
                at.meet().await;
                at.meet().await;
                at.meet().await;
                let _ = next_message_with_prefix(&mut channel, "still").await;
                heard.store(true, std::sync::atomic::Ordering::SeqCst);
                at.meet().await;
                drop(channel);
                me.conn.shutdown_kernel().await
            }
        });
        let approved = GroupTestKernel::new(move |remote, mut events: Events| async move {
            let me = Account::sign_up(remote, addr, "app").await?;
            at.meet().await;
            at.meet().await;
            let member = *member_cid.get().expect("the member is in");
            publishes_key_packages_as(me.cid(), names(me.cid(), member));
            me.ask_to_join(at.key(), me.cid()).await?;
            at.meet().await;
            let opened = channel_opened(&mut events).await;
            assert!(opened.is_none(), "it entered under another account's name");
            at.meet().await;
            at.meet().await;
            me.conn.shutdown_kernel().await
        });
        let (owner, member) = (client_node(owner), client_node(member));
        run_trio(server, owner, member, client_node(approved)).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_key_package_sent_in_another_accounts_name_is_not_relayed() {
        let names = |me, member| KeyPackageNames {
            message: member,
            leaf: me,
        };
        publishes(names, |member, _| vec![member]).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_key_package_made_in_another_accounts_name_is_not_relayed() {
        let names = |me, member| KeyPackageNames {
            message: me,
            leaf: member,
        };
        publishes(names, |member, _| vec![member]).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_owner_handed_a_key_package_made_in_a_members_name_adds_nothing() {
        relay_key_packages_unread();
        let names = |me, member| KeyPackageNames {
            message: me,
            leaf: member,
        };
        publishes(names, |member, approved| vec![member, approved]).await;
    }
}
