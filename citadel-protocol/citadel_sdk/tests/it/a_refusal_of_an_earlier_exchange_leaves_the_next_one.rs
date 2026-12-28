#![cfg(not(target_family = "wasm"))]
//! A refusal that names a pair's earlier exchange, handled by the server after the pair's next
//! accept, leaves that next exchange alone: it links and carries a message each way.
//!
//! The ends read the server as an earlier release, so neither refuses the first exchange when
//! it stops: the server still holds what that exchange's accept recorded when the second dial
//! is accepted. The dialler then refuses the first exchange's ticket by hand, as an end does
//! that finds no exchange for a late answer, while the responder has yet to hear the second
//! exchange's first stage.
//!
//! Over a real server, with the responder behind the tests' own proxy.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::NO_FRAME;
    use crate::common::link_kill::KillableProxy;
    use crate::dials::settings;
    use crate::group::{register_connect_and_befriend, Events};
    use crate::hand_sent_refusal::refuses;
    use crate::unanswered_exchange::{
        accepts, level, next_channel, refused_on, run_with_an_earlier_server, says_and_hears,
        PEER_SIGNAL, TOLD_WITHIN,
    };
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Notify;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::net::SocketAddr;
    use std::sync::{Arc, OnceLock};
    use std::time::Duration;

    const FROM_THE_DIALLER: &[u8] = b"from the dialler";
    const FROM_THE_RESPONDER: &[u8] = b"from the responder";
    /// Long enough for a frame sent now to be on the wire.
    const ON_ITS_WAY: Duration = Duration::from_secs(2);

    type Remote = NodeRemote<StackedRatchet>;

    /// What the two ends tell each other outside the protocol.
    #[derive(Default)]
    struct Steps {
        dialler_told: Notify,
        responder_stopped: Notify,
        refused: Notify,
        first_ticket: OnceLock<Ticket>,
    }

    /// Dials and is told at the limit. Once the responder stopped too, dials again and, with
    /// that dial accepted and its first stage on the way, refuses the first exchange's ticket.
    async fn dials_twice_and_refuses_the_first(
        remote: Remote,
        addr: SocketAddr,
        me: String,
        peer: String,
        steps: Arc<Steps>,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        let pair = target.try_as_peer_connection().await?;
        wait_for_peers().await;
        let first = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let ended = tokio::time::timeout(TOLD_WITHIN, first)
            .await
            .expect("the dial's caller was never told");
        assert!(ended.is_err(), "the first dial linked");
        steps.dialler_told.notify_one();
        steps.responder_stopped.notified().await;
        let again = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        tokio::pin!(again);
        let early = tokio::time::timeout(ON_ITS_WAY, &mut again).await;
        assert!(
            early.is_err(),
            "the second dial ended before its stage was heard"
        );
        let first_ticket = *steps.first_ticket.get().expect("the first accept's ticket");
        refuses(&remote, conn.cid, pair, first_ticket).await?;
        steps.refused.notify_one();
        let link = tokio::time::timeout(TOLD_WITHIN, again)
            .await
            .expect("the second dial never ended")?;
        says_and_hears(link.channel, FROM_THE_DIALLER, FROM_THE_RESPONDER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Answers the first exchange late and stops at its own limit. Accepts the second dial with
    /// the server's frames held from the next peer signal on, and hears them once the server
    /// has had the dialler's refusal.
    async fn accepts_the_second_ahead_of_the_refusal(
        remote: Remote,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
        steps: Arc<Steps>,
    ) -> Result<(), NetworkError> {
        proxy.withhold_down.arm(NO_FRAME.0, NO_FRAME.1);
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        wait_for_peers().await;
        let hold = || proxy.withhold_down.hold_from(PEER_SIGNAL.0, PEER_SIGNAL.1);
        let ticket = accepts(&remote, conn.cid, &mut events, hold).await?;
        proxy.withhold_down.holding().await;
        steps.dialler_told.notified().await;
        proxy.withhold_down.release();
        let error = refused_on(&mut events, ticket).await;
        assert!(error.contains("did not answer the key exchange"), "{error}");
        steps.first_ticket.set(ticket).expect("set once");
        steps.responder_stopped.notify_one();
        let _ = accepts(&remote, conn.cid, &mut events, hold).await?;
        steps.refused.notified().await;
        tokio::time::sleep(ON_ITS_WAY).await;
        proxy.withhold_down.release();
        let channel = next_channel(&mut events).await;
        says_and_hears(channel, FROM_THE_RESPONDER, FROM_THE_DIALLER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_refusal_of_an_earlier_exchange_after_the_next_accept_leaves_that_exchange() {
        let steps = Arc::new(Steps::default());
        let shared = steps.clone();
        run_with_an_earlier_server(
            move |remote, _events, addr, me, peer| {
                Box::pin(dials_twice_and_refuses_the_first(
                    remote, addr, me, peer, steps,
                ))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(accepts_the_second_ahead_of_the_refusal(
                    remote, events, proxy, me, peer, shared,
                ))
            },
        )
        .await;
    }
}
