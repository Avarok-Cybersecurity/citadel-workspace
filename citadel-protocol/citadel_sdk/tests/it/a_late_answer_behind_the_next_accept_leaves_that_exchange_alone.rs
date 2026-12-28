#![cfg(not(target_family = "wasm"))]
//! An ended exchange's late answer that reaches the dialler after the pair's next accept reached
//! the server leaves that next exchange alone: it links and carries a message each way.
//!
//! The responder's answer to the first exchange is held on its way to the server until both
//! ends were told that exchange ended. The dialler dials again and the responder accepts, with
//! that accept waiting behind the held answer. Let through together, the server relays the
//! answer and then handles the accept; whatever the dialler says to the answer comes after.
//!
//! Over a real server, with the responder behind the tests' own proxy.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::NO_FRAME;
    use crate::common::link_kill::KillableProxy;
    use crate::dials::settings;
    use crate::group::{register_connect_and_befriend, Events};
    use crate::unanswered_exchange::{
        accepts, level, next_channel, refused_on, run, says_and_hears, PEER_SIGNAL, TOLD_WITHIN,
    };
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Notify;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::net::SocketAddr;
    use std::sync::Arc;
    use std::time::Duration;

    const FROM_THE_DIALLER: &[u8] = b"from the dialler";
    const FROM_THE_RESPONDER: &[u8] = b"from the responder";
    /// Long enough for a frame sent now to be on the wire.
    const ON_ITS_WAY: Duration = Duration::from_secs(2);

    type Remote = NodeRemote<StackedRatchet>;

    /// Dials and is told at the limit; once the responder was told too, dials again and links.
    async fn dials_twice(
        remote: Remote,
        addr: SocketAddr,
        me: String,
        peer: String,
        responder_told: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        let first = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let ended = tokio::time::timeout(TOLD_WITHIN, first)
            .await
            .expect("the dial's caller was never told");
        assert!(ended.is_err(), "the first dial linked");
        responder_told.notified().await;
        let again = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let link = tokio::time::timeout(TOLD_WITHIN, again)
            .await
            .expect("the second dial never ended")?;
        says_and_hears(link.channel, FROM_THE_DIALLER, FROM_THE_RESPONDER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Answers the first exchange with the answer held on its way to the server, is told the
    /// dialler ended it at its limit, accepts the second dial behind the held answer, and lets both through.
    async fn accepts_behind_its_late_answer(
        remote: Remote,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
        told: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        proxy.withhold.arm(NO_FRAME.0, NO_FRAME.1);
        proxy.withhold_down.arm(NO_FRAME.0, NO_FRAME.1);
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        wait_for_peers().await;
        let hold = || proxy.withhold_down.hold_from(PEER_SIGNAL.0, PEER_SIGNAL.1);
        let ticket = accepts(&remote, conn.cid, &mut events, hold).await?;
        proxy.withhold_down.holding().await;
        proxy.withhold.hold_from(PEER_SIGNAL.0, PEER_SIGNAL.1);
        // This end's limit starts when it hears the stage, later than the dialler's.
        tokio::time::sleep(ON_ITS_WAY).await;
        proxy.withhold_down.release();
        proxy.withhold.holding().await;
        let error = refused_on(&mut events, ticket).await;
        assert!(error.contains("ended the key exchange"), "{error}");
        told.notify_one();
        let _ = accepts(&remote, conn.cid, &mut events, || {}).await?;
        tokio::time::sleep(ON_ITS_WAY).await;
        proxy.withhold.release();
        let channel = next_channel(&mut events).await;
        says_and_hears(channel, FROM_THE_RESPONDER, FROM_THE_DIALLER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_late_answer_behind_the_next_accept_leaves_that_exchange_alone() {
        let told = Arc::new(Notify::new());
        let heard = told.clone();
        run(
            move |remote, _events, addr, me, peer| {
                Box::pin(dials_twice(remote, addr, me, peer, heard))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(accepts_behind_its_late_answer(
                    remote, events, proxy, me, peer, told,
                ))
            },
        )
        .await;
    }
}
