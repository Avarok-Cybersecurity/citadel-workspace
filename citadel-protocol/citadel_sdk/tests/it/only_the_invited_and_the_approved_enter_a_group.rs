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
    use std::sync::atomic::AtomicBool;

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
    async fn an_owner_handed_a_key_package_made_in_a_members_name_adds_nothing() {
        let names = |me, member| KeyPackageNames {
            message: me,
            leaf: member,
        };
        publishes(names, |member, approved| vec![member, approved]).await;
    }
}
