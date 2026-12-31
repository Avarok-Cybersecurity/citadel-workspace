#![cfg(not(target_family = "wasm"))]
//! A member that has read a Commit applies it when its stream ends before it could, and reads and
//! is read by its group at the new epoch.
//!
//! ```text
//! O creates a group with A and C; once both are in, A holds every Commit it receives
//! O kicks C → the removal Commit reaches A and is held
//! A's stream ends (reset, or its path given up by A); A heals, then applies the Commit
//! O sends "from O" → A reads it; A sends "from A" → O reads it; neither drops a message
//! ```
//!
//! The same where O's stream ends while the server holds the Commit.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::group::*;
    use crate::common::group_epoch::*;
    use crate::common::held_store::{heals, managed_client, read_so_far, PATIENCE};
    use crate::common::link_kill::KillableProxy;
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Barrier;
    use citadel_proto::test_hooks::{hold_group_relays, hold_inbound_commits};
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::server_info;
    use rstest::rstest;
    use std::future::Future;
    use std::net::SocketAddr;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;

    type Conn = CitadelClientServerConnection<StackedRatchet>;

    /// O or A, in the group.
    struct Member {
        conn: Conn,
        remote: NodeRemote<StackedRatchet>,
        channel: GroupChannel,
        events: Events,
        proxy: KillableProxy,
        sync: Arc<Barrier>,
    }

    impl Member {
        async fn says(&self, text: &'static str) -> Result<(), NetworkError> {
            self.channel
                .send_message(SecBuffer::from(text.as_bytes()))
                .await
        }
    }

    #[derive(Clone, Copy, Debug)]
    enum Loss {
        Reset,
        GivenUp,
    }

    async fn sign_in(
        remote: &NodeRemote<StackedRatchet>,
        addr: SocketAddr,
        me: &str,
    ) -> Result<Conn, NetworkError> {
        let accept = CertVerification::SelfSignedAccepted;
        let _ = remote
            .register_with_defaults(addr, me, me, PASSWORD, accept)
            .await?;
        connect(remote, me).await
    }

    async fn joins(
        remote: &NodeRemote<StackedRatchet>,
        events: &mut Events,
        me: &str,
    ) -> Result<GroupChannel, NetworkError> {
        let invitation = next_invitation(events).await;
        let _ = responses::group_invite(invitation, true, remote).await?;
        Ok(next_group_channel(events, me).await)
    }

    /// The next message on `channel`; one it could not read fails the test.
    async fn reads(channel: &mut GroupChannel, who: &str) -> String {
        let next = async {
            loop {
                match channel.recv().await {
                    Some(GroupBroadcastPayload::Message { payload, .. }) => {
                        return String::from_utf8_lossy(payload.as_ref()).to_string()
                    }
                    Some(GroupBroadcastPayload::Event {
                        payload: GroupBroadcast::MessageDropped { reason, .. },
                    }) => panic!("{who} could not read a message: {reason}"),
                    Some(_) => {}
                    None => panic!("{who}'s group channel closed"),
                }
            }
        };
        tokio::time::timeout(PATIENCE, next)
            .await
            .unwrap_or_else(|_| panic!("{who} read nothing"))
    }

    /// Runs the group: `owner` and `member` with O's and A's connection, channel, events and proxy
    /// once O, A and C are in it. `owner` removes C.
    async fn run<O, OF, A, AF>(owner: O, member: A)
    where
        O: FnOnce(Member, u64) -> OF + Send + Sync + 'static,
        OF: Future<Output = Result<(), NetworkError>> + Send + 'static,
        A: FnOnce(Member) -> AF + Send + Sync + 'static,
        AF: Future<Output = Result<(), NetworkError>> + Send + 'static,
    {
        citadel_logging::setup_log();
        let (server, server_addr) = server_info::<StackedRatchet>();
        let o_proxy = KillableProxy::start(server_addr).await;
        let a_proxy = KillableProxy::start(server_addr).await;
        let sync = Arc::new(Barrier::new(3));
        let c_cid = Arc::new(AtomicU64::new(UNSET));

        let o = {
            let (sync, c_cid) = (sync.clone(), c_cid.clone());
            managed_client(move |remote, events| async move {
                let conn = sign_in(&remote, o_proxy.addr, "commit_o").await?;
                sync.wait().await;
                befriend(&conn, conn.cid, "commit_o", "commit_a").await?;
                befriend(&conn, conn.cid, "commit_o", "commit_c").await?;
                let invited = ["commit_a", "commit_c"].map(|name| name.to_string().into());
                let channel = conn.create_group(Some(invited.to_vec())).await?;
                sync.wait().await; // both are in
                let member = Member {
                    conn,
                    remote: remote.clone(),
                    channel,
                    events,
                    proxy: o_proxy,
                    sync: sync.clone(),
                };
                owner(member, c_cid.load(Ordering::SeqCst)).await?;
                sync.wait().await;
                remote.shutdown().await
            })
        };
        let a = {
            let sync = sync.clone();
            managed_client(move |remote, mut events| async move {
                let conn = sign_in(&remote, a_proxy.addr, "commit_a").await?;
                sync.wait().await;
                befriend(&conn, conn.cid, "commit_a", "commit_o").await?;
                let channel = joins(&remote, &mut events, "commit_a").await?;
                sync.wait().await; // both are in
                let joined = Member {
                    conn,
                    remote: remote.clone(),
                    channel,
                    events,
                    proxy: a_proxy,
                    sync: sync.clone(),
                };
                member(joined).await?;
                sync.wait().await;
                remote.shutdown().await
            })
        };
        let c = managed_client(move |remote, mut events| async move {
            let conn = sign_in(&remote, server_addr, "commit_c").await?;
            c_cid.store(conn.cid, Ordering::SeqCst);
            sync.wait().await;
            befriend(&conn, conn.cid, "commit_c", "commit_o").await?;
            let _channel = joins(&remote, &mut events, "commit_c").await?;
            sync.wait().await; // both are in
            sync.wait().await; // the Commit may be made
            sync.wait().await; // the Commit is applied
            sync.wait().await;
            remote.shutdown().await
        });
        run_trio(server, o, a, c).await;
    }

    #[rstest]
    #[tokio::test(flavor = "multi_thread")]
    async fn a_member_applies_a_commit_it_read_before_the_cut(
        #[values(Loss::Reset, Loss::GivenUp)] loss: Loss,
    ) {
        run(
            |mut o, c_cid| async move {
                o.sync.wait().await; // A holds its Commits
                o.channel.kick(c_cid).await?;
                o.sync.wait().await; // A applied the Commit
                o.says("from O").await?;
                assert_eq!(reads(&mut o.channel, "O").await, "from A");
                Ok(())
            },
            move |mut a| async move {
                let mut hold = hold_inbound_commits(a.conn.cid);
                a.sync.wait().await; // A holds its Commits
                hold.arrived().await;
                match loss {
                    Loss::Reset => a.proxy.reset(),
                    Loss::GivenUp => assert!(a.remote.repath_session(a.conn.cid).await?),
                }
                heals(&mut a.events).await;
                tokio::time::timeout(PATIENCE, hold.release())
                    .await
                    .expect("the Commit was never applied");
                a.sync.wait().await; // A applied the Commit
                assert_eq!(reads(&mut a.channel, "A").await, "from O");
                a.says("from A").await
            },
        )
        .await;
    }

    /// The owner's Commit waits at the server behind a message of the owner's when the owner's
    /// stream ends: both reach the member, in order.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_commit_the_server_read_before_the_cut_reaches_the_member() {
        run(
            |mut o, c_cid| async move {
                o.sync.wait().await;
                let mut hold = hold_group_relays(o.conn.cid);
                o.says("before").await?;
                hold.arrived().await;
                o.channel.kick(c_cid).await?;
                read_so_far(&o.remote, o.conn.cid).await;
                o.proxy.reset();
                heals(&mut o.events).await;
                read_so_far(&o.remote, o.conn.cid).await;
                drop(hold);
                o.says("from O").await?;
                o.sync.wait().await;
                assert_eq!(reads(&mut o.channel, "O").await, "from A");
                Ok(())
            },
            |mut a| async move {
                a.sync.wait().await;
                a.sync.wait().await;
                assert_eq!(reads(&mut a.channel, "A").await, "before");
                assert_eq!(reads(&mut a.channel, "A").await, "from O");
                a.says("from A").await
            },
        )
        .await;
    }
}
