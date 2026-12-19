#![cfg(not(target_family = "wasm"))]
//! A peer connect the server answers while a C2S rekey lands does not freeze the server.
//!
//! Each C2S rekey on a server rotates the session's resume link (reattach v3), which writes the
//! session manager. The server answered an accepted connect holding the session manager's read
//! lock and, forging the pair's routes inside it, read it again to tell the account's other
//! devices: with a writer queued between the two reads, the second waited on the writer and the
//! writer on the first, and every task touching the session manager stopped for good
//! (release/next-1219, Playwright shard 2, 03:04:37).
//!
//! A test hook holds the server inside its first read until the rekey's writer is queued, so
//! the interleaving happens on every run.

#[cfg(all(test, feature = "localhost-testing", feature = "multi-threaded"))]
mod tests {
    use crate::dials::{channel_from, next_offer, settings, DEADLINE};
    use crate::group::{register_connect_and_befriend, Events, GroupTestKernel};
    use citadel_io::tokio;
    use citadel_proto::test_hooks::reads::{hold_answer_until_a_writer_queues, HeldRead};
    use citadel_sdk::prefabs::server::empty::EmptyKernel;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{server_test_node, wait_for_peers, TestBarrier};
    use std::time::Duration;

    const LEVEL: SecurityLevel = SecurityLevel::Standard;

    async fn next(held: &mut tokio::sync::mpsc::UnboundedReceiver<HeldRead>) -> HeldRead {
        tokio::time::timeout(DEADLINE, held.recv())
            .await
            .expect("the held read reports")
            .expect("the hook stays armed")
    }

    /// `a` dials; the server's answer to `a` is held until `a`'s rekey queues a writer.
    async fn dials_and_rekeys(
        conn: &CitadelClientServerConnection<StackedRatchet>,
        events: &mut Events,
        peer: &str,
    ) -> Result<(), NetworkError> {
        let target = conn.find_target(conn.cid, peer.to_string()).await?;
        let mut held = hold_answer_until_a_writer_queues(conn.cid);
        wait_for_peers().await;
        let dial = target.connect_to_peer_custom(settings(LEVEL), UdpMode::Disabled, None);
        let rekey_when_held = async {
            assert_eq!(next(&mut held).await, HeldRead::Arrived);
            conn.rekey().await?;
            assert_eq!(next(&mut held).await, HeldRead::WriterQueued);
            Ok::<_, NetworkError>(())
        };
        let (channel, rekeyed) = tokio::join!(channel_from(Some(dial), events), rekey_when_held);
        rekeyed?;
        wait_for_peers().await;
        drop(channel);
        Ok(())
    }

    async fn accepts(
        remote: &NodeRemote<StackedRatchet>,
        events: &mut Events,
    ) -> Result<(), NetworkError> {
        wait_for_peers().await;
        let offer = next_offer(events).await;
        citadel_sdk::responses::peer_connect(offer, true, remote, None).await?;
        let channel = channel_from(None::<std::future::Pending<_>>, events).await;
        wait_for_peers().await;
        drop(channel);
        Ok(())
    }

    async fn one_end(
        remote: NodeRemote<StackedRatchet>,
        mut events: Events,
        addr: std::net::SocketAddr,
        me: String,
        peer: String,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        if me.starts_with("a_") {
            dials_and_rekeys(&conn, &mut events, &peer).await?;
        } else {
            accepts(&remote, &mut events).await?;
        }
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_connect_accepted_during_a_rekey_does_not_freeze_the_server() {
        citadel_logging::setup_log();
        TestBarrier::setup(2);
        let (server, addr) = server_test_node(EmptyKernel::<StackedRatchet>::default(), |_| {});
        let tag = uuid::Uuid::new_v4().to_string()[..8].to_string();
        let (a, b) = (format!("a_{tag}"), format!("b_{tag}"));
        let node = |me: String, peer: String| {
            citadel_sdk::test_common::node_builder()
                .with_link_manager(citadel_sdk::test_common::link_mode())
                .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
                .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
                .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
                .build(GroupTestKernel::new(move |remote, events| {
                    one_end(remote, events, addr, me, peer)
                }))
                .unwrap()
        };
        let clients = futures::future::try_join(node(a.clone(), b.clone()), node(b, a));
        let outcome = citadel_io::time::runnable_timeout(Duration::from_secs(90), async move {
            tokio::select! {
                res = server => Err(NetworkError::msg(format!("server ended: {:?}", res.map(|_| ())))),
                res = clients => res.map(|_| ()),
            }
        })
        .await
        .expect("the server froze");
        assert!(outcome.is_ok(), "{outcome:?}");
    }
}
