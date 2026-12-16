#![cfg(not(target_family = "wasm"))]
//! A packet refused on a reliable, ordered transport ends its connection, and both ends report
//! the same typed reason.
//!
//! Nothing arrives twice or out of order on such a transport, so a refusal is a hole every later
//! message would wait behind for good. The refusing end tells the sending end why, then closes:
//!
//! - `a_refused_p2p_packet_ends_that_connection_for_both_ends`: the receiver ends the P2P
//!   connection; both ends report the same `Integrity(Replay { .. })`, nothing sent after the
//!   hole is read, and both sessions with the server carry on.
//! - `a_c2s_packet_refused_by_the_client_ends_the_session_for_both_ends` and
//!   `..._by_the_server_...`: the refusing end reports `CloseReason::Integrity(failure)`, the
//!   sending end `CloseReason::Peer(Some(Integrity(failure)))`, the same failure.
//!
//! The refusal is real: `test_hooks::refuse_next_group_packet` spends the packet's anti-replay
//! number on a copy first, so the window refuses the packet itself. Ordering is by events and
//! barriers, never by sleeps.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::dials::DEADLINE;
    use crate::group::{connect, register_connect_and_befriend, Events, GroupTestKernel, PASSWORD};
    use crate::lane::{first_end_of, open_link, run_pair};
    use citadel_io::tokio;
    use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
    use citadel_proto::test_hooks::refuse_next_group_packet;
    use citadel_sdk::async_trait;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::StreamExt;
    use std::sync::Mutex;
    use std::time::Duration;

    /// What each end of the P2P connection reported.
    static P2P_ENDS: Mutex<Vec<Option<DisconnectReason>>> = Mutex::new(Vec::new());

    async fn one_end(
        remote: NodeRemote<StackedRatchet>,
        mut events: Events,
        addr: std::net::SocketAddr,
        me: String,
        peer: String,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        let peer_cid = target
            .try_as_peer_connection()
            .await?
            .get_original_target_cid();
        wait_for_peers().await;
        let channel =
            open_link(&remote, &target, &mut events, &me, SecurityLevel::Standard).await?;
        let connection = channel
            .connection_id()
            .expect("a P2P channel names its connection");
        let (mut tx, mut rx) = channel.split();
        wait_for_peers().await;
        if me.starts_with("a_") {
            tx.send(b"before".to_vec()).await?;
            wait_for_peers().await; // b read it, and refuses what comes next
            wait_for_peers().await;
            tx.send(b"the hole".to_vec()).await?;
            let _ = tx.send(b"after the hole".to_vec()).await;
        } else {
            let first = tokio::time::timeout(DEADLINE, rx.next()).await.unwrap();
            assert_eq!(first.map(|m| m.as_ref().to_vec()), Some(b"before".to_vec()));
            wait_for_peers().await;
            refuse_next_group_packet(false, conn.cid, peer_cid);
            wait_for_peers().await;
        }
        let reason = first_end_of(&mut events, connection).await;
        assert!(
            matches!(
                reason,
                Some(DisconnectReason::Integrity(IntegrityFailure::Replay { .. }))
            ),
            "{me} is told why the connection ended: {reason:?}"
        );
        P2P_ENDS.lock().unwrap().push(reason);
        if !me.starts_with("a_") {
            let rest = tokio::time::timeout(DEADLINE, rx.next())
                .await
                .expect("the channel ends with its connection");
            assert!(rest.is_none(), "read past the hole: {rest:?}");
        }
        // Only the P2P connection ended: the session with the server carries on.
        let rekeyed = tokio::time::timeout(DEADLINE, conn.rekey()).await;
        assert!(
            matches!(rekeyed, Ok(Ok(_))),
            "{me}'s session outlives the connection: {rekeyed:?}"
        );
        wait_for_peers().await;
        drop((tx, rx));
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_refused_p2p_packet_ends_that_connection_for_both_ends() {
        run_pair(one_end).await;
        let ends = P2P_ENDS.lock().unwrap().clone();
        assert_eq!(ends.len(), 2, "{ends:?}");
        assert_eq!(ends[0], ends[1], "both ends report the same failure");
    }

    /// A server kernel that hands on the reason of every session end it hears of.
    struct ServerEnds(UnboundedSender<Option<CloseReason>>);

    #[async_trait]
    impl NetKernel<StackedRatchet> for ServerEnds {
        fn load_remote(&mut self, _: NodeRemote<StackedRatchet>) -> Result<(), NetworkError> {
            Ok(())
        }
        async fn on_start(&self) -> Result<(), NetworkError> {
            Ok(())
        }
        async fn on_node_event_received(
            &self,
            message: NodeResult<StackedRatchet>,
        ) -> Result<(), NetworkError> {
            if let NodeResult::Disconnect(Disconnect { reason, .. }) = message {
                let _ = self.0.send(reason);
            }
            Ok(())
        }
        async fn on_stop(&mut self) -> Result<(), NetworkError> {
            Ok(())
        }
    }

    /// One C2S session whose next group packet the server (`at_server`) or the client refuses;
    /// returns how the client and the server reported its end.
    async fn c2s_refusal(at_server: bool) -> (Option<CloseReason>, Option<CloseReason>) {
        use citadel_sdk::test_common::server_test_node;
        citadel_logging::setup_log();
        let (server_ends, mut server_reasons) = unbounded_channel();
        let (server, addr) = server_test_node(ServerEnds(server_ends), |_| {});
        let user = format!("c_{}", &uuid::Uuid::new_v4().to_string()[..8]);
        let (reason_tx, reason_rx) = tokio::sync::oneshot::channel();
        let kernel = GroupTestKernel::new(
            move |remote: NodeRemote<StackedRatchet>, mut events: Events| async move {
                let _ = remote
                    .register_with_defaults(
                        addr,
                        &user,
                        &user,
                        PASSWORD,
                        CertVerification::SelfSignedAccepted,
                    )
                    .await?;
                let conn = connect(&remote, &user).await?;
                refuse_next_group_packet(at_server, conn.cid, 0);
                // The rekey's first group packet each way: the refusing end refuses one.
                let _ = tokio::time::timeout(DEADLINE, conn.rekey()).await;
                let reason = tokio::time::timeout(DEADLINE, async {
                    while let Some(event) = events.recv().await {
                        if let NodeResult::Disconnect(Disconnect { reason, .. }) = event {
                            return reason;
                        }
                    }
                    None
                })
                .await
                .expect("the session's end is reported");
                let _ = reason_tx.send(reason);
                remote.shutdown().await
            },
        );
        let client = citadel_sdk::test_common::node_builder()
            .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
            .with_direct_path(DirectPathPolicy::CONSERVATIVE)
            // A managed link reattaches a dropped stream: a refusal must end the session anyway.
            .with_link_manager(citadel_sdk::test_common::managed(
                citadel_sdk::test_common::ManualClock::new(),
            ))
            .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
            .build(kernel)
            .unwrap();
        // The server keeps running until it has reported the session's end too.
        let ran = citadel_io::time::runnable_timeout(Duration::from_secs(120), async move {
            let both = async move {
                client.await?;
                let server = tokio::time::timeout(DEADLINE, server_reasons.recv()).await;
                Ok::<_, NetworkError>(server.ok().flatten())
            };
            tokio::select! {
                res = server => Err(NetworkError::msg(format!("server ended: {:?}", res.map(|_| ())))),
                res = both => res,
            }
        })
        .await
        .expect("test timed out");
        let server = ran
            .expect("the client and the server ran")
            .expect("the server reports the session's end");
        let client = reason_rx.await.expect("the client reported its end");
        (client, server)
    }

    /// The refusing end's reason and the sending end's carry the same replay failure.
    fn assert_same_failure(refusing: Option<CloseReason>, sending: Option<CloseReason>) {
        let Some(CloseReason::Integrity(failure)) = refusing else {
            panic!("the refusing end reports the integrity failure: {refusing:?}");
        };
        assert!(
            matches!(failure, IntegrityFailure::Replay { .. }),
            "{failure:?}"
        );
        assert_eq!(
            sending,
            Some(CloseReason::Peer(Some(DisconnectReason::Integrity(
                failure
            )))),
            "the sending end is told the same failure"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_c2s_packet_refused_by_the_client_ends_the_session_for_both_ends() {
        let (client, server) = c2s_refusal(false).await;
        assert_same_failure(client, server);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_c2s_packet_refused_by_the_server_ends_the_session_for_both_ends() {
        let (client, server) = c2s_refusal(true).await;
        assert_same_failure(server, client);
    }
}
