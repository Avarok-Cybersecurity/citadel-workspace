#![cfg(not(target_family = "wasm"))]
//! Through a server from before the release that keeps a later exchange's routes, an end sends
//! no refusal of an exchange that ended on its side: a late answer is ignored, the responder
//! stops at its own limit, and the pair's next dial links.
//!
//! Both ends read the server as the oldest release a node takes part with. The responder hears
//! the dialler's first stage only after the dialler's limit, and answers it late.
//!
//! Over a real server, with the responder behind the tests' own proxy.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::NO_FRAME;
    use crate::common::link_kill::KillableProxy;
    use crate::dials::settings;
    use crate::group::{register_connect_and_befriend, Events};
    use crate::unanswered_exchange::{
        accepts, level, next_channel, refused_on, run_with_a_dialler_that_refuses_nothing,
        run_with_an_earlier_server, says_and_hears, PEER_SIGNAL, TOLD_WITHIN,
    };
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Notify;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::net::SocketAddr;
    use std::sync::Arc;

    const FROM_THE_DIALLER: &[u8] = b"from the dialler";
    const FROM_THE_RESPONDER: &[u8] = b"from the responder";

    type Remote = NodeRemote<StackedRatchet>;

    /// Dials and is told at the limit; once the responder stopped too, dials again and links.
    async fn dials_twice(
        remote: Remote,
        addr: SocketAddr,
        me: String,
        peer: String,
        told: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        let first = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let ended = tokio::time::timeout(TOLD_WITHIN, first)
            .await
            .expect("the dial's caller was never told");
        assert!(ended.is_err(), "the first dial linked");
        told.notify_one();
        wait_for_peers().await;
        let again = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let link = tokio::time::timeout(TOLD_WITHIN, again)
            .await
            .expect("the second dial never ended")?;
        says_and_hears(link.channel, FROM_THE_DIALLER, FROM_THE_RESPONDER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Hears the first stage after the dialler's limit and answers it; nobody refuses that
    /// answer, so it is told at its own limit. Then accepts the next dial.
    async fn answers_late_and_stops_at_its_limit(
        remote: Remote,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
        told: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        proxy.withhold_down.arm(NO_FRAME.0, NO_FRAME.1);
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        wait_for_peers().await;
        let hold = || proxy.withhold_down.hold_from(PEER_SIGNAL.0, PEER_SIGNAL.1);
        let ticket = accepts(&remote, conn.cid, &mut events, hold).await?;
        proxy.withhold_down.holding().await;
        told.notified().await;
        proxy.withhold_down.release();
        let error = refused_on(&mut events, ticket).await;
        assert!(error.contains("did not answer the key exchange"), "{error}");
        wait_for_peers().await;
        let _ = accepts(&remote, conn.cid, &mut events, || {}).await?;
        let channel = next_channel(&mut events).await;
        says_and_hears(channel, FROM_THE_RESPONDER, FROM_THE_DIALLER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn with_an_earlier_server_a_late_answer_is_ignored_and_the_next_dial_links() {
        let told = Arc::new(Notify::new());
        let heard = told.clone();
        run_with_an_earlier_server(
            move |remote, _events, addr, me, peer| {
                Box::pin(dials_twice(remote, addr, me, peer, told))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(answers_late_and_stops_at_its_limit(
                    remote, events, proxy, me, peer, heard,
                ))
            },
        )
        .await;
    }

    /// The dialler alone sends no refusal, as an end from an earlier release: the responder
    /// stops at its own limit, says so, and the next dial links.
    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_dialler_that_refuses_nothing_ignores_a_late_answer_and_the_next_dial_links() {
        let told = Arc::new(Notify::new());
        let heard = told.clone();
        run_with_a_dialler_that_refuses_nothing(
            move |remote, _events, addr, me, peer| {
                Box::pin(dials_twice(remote, addr, me, peer, told))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(answers_late_and_stops_at_its_limit(
                    remote, events, proxy, me, peer, heard,
                ))
            },
        )
        .await;
    }
}
