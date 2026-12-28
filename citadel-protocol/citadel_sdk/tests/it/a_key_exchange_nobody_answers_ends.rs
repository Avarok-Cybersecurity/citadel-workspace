#![cfg(not(target_family = "wasm"))]
//! A key exchange whose first stage gets no answer ends at its limit, and the dial it belongs
//! to is told.
//!
//! The responder accepts the dial and then hears nothing more from the server: its side of the
//! link loses every frame from the next peer signal on, as the dialler sees an end that drops
//! the stage. The dialler's exchange ends after the stage limit and its caller gets the error.
//!
//! A responder that hears the first stage only after that limit is told the exchange ended, by
//! the dialler's refusal of it, and takes the pair's next dial.
//!
//! Over a real server, with the responder behind the tests' own proxy.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::NO_FRAME;
    use crate::common::link_kill::KillableProxy;
    use crate::dials::settings;
    use crate::group::{register_connect_and_befriend, Events};
    use crate::unanswered_exchange::{
        accepts, level, next_channel, refused_on, run, run_with_a_responder_that_refuses_nothing,
        PEER_SIGNAL, TOLD_WITHIN,
    };
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Notify;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::StreamExt;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    /// No sooner than this: an earlier answer is some other refusal.
    const NOT_BEFORE: Duration = Duration::from_secs(25);

    /// Dials the peer and expects the dial to end with the unanswered exchange's error.
    async fn dials(
        remote: NodeRemote<StackedRatchet>,
        addr: std::net::SocketAddr,
        me: String,
        peer: String,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        let from = Instant::now();
        let dial = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let ended = tokio::time::timeout(TOLD_WITHIN, dial)
            .await
            .expect("the dial's caller was never told");
        let waited = from.elapsed();
        let error = match ended {
            Ok(_) => panic!("the dial linked with a peer that never answered"),
            Err(err) => err.into_string(),
        };
        println!("the dial ended after {waited:?}: {error}");
        assert!(
            error.contains("did not answer the key exchange"),
            "the dial ended for another reason: {error}"
        );
        assert!(waited >= NOT_BEFORE, "the dial ended after only {waited:?}");
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Accepts the peer's dial, then loses every frame the server sends from the next peer
    /// signal on.
    async fn accepts_and_hears_nothing(
        remote: NodeRemote<StackedRatchet>,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
    ) -> Result<(), NetworkError> {
        proxy.withhold_down.arm(NO_FRAME.0, NO_FRAME.1);
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        wait_for_peers().await;
        let lose = || proxy.withhold_down.arm(PEER_SIGNAL.0, PEER_SIGNAL.1);
        let _ = accepts(&remote, conn.cid, &mut events, lose).await?;
        proxy.withhold_down.withheld().await;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    const AFTER_THE_LIMIT: &[u8] = b"after the limit";

    /// Dials, is told at the limit, lets the peer hear the server again, then dials once more
    /// and links.
    async fn dials_again_after_the_limit(
        remote: NodeRemote<StackedRatchet>,
        addr: std::net::SocketAddr,
        me: String,
        peer: String,
        told: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        let dial = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let ended = tokio::time::timeout(TOLD_WITHIN, dial)
            .await
            .expect("the dial's caller was never told");
        assert!(
            ended.is_err(),
            "the dial linked with a peer that had not answered"
        );
        told.notify_one();
        // The peer hears that the exchange ended before the next dial.
        wait_for_peers().await;
        let from = Instant::now();
        let again = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let link = tokio::time::timeout(TOLD_WITHIN, again)
            .await
            .expect("the second dial never ended")?;
        println!("the second dial linked after {:?}", from.elapsed());
        let (mut tx, _rx) = link.channel.split();
        tx.send(SecBuffer::from(AFTER_THE_LIMIT)).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Accepts the dial with the server's frames held from the next peer signal on; once the
    /// dialler was told, hears them: the first stage, and the dialler's refusal of the exchange
    /// on the accept's ticket. Then accepts the next dial and reads what the dialler sends.
    async fn hears_late_then_links(
        remote: NodeRemote<StackedRatchet>,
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
        println!("the accept was told: {error}");
        assert!(error.contains("ended the key exchange"), "{error}");
        wait_for_peers().await;
        let _ = accepts(&remote, conn.cid, &mut events, || {}).await?;
        let channel = next_channel(&mut events).await;
        let (_tx, mut rx) = channel.split();
        let got = tokio::time::timeout(TOLD_WITHIN, rx.next())
            .await
            .expect("nothing came over the link")
            .expect("the link ended");
        assert_eq!(got.as_ref(), AFTER_THE_LIMIT);
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_responder_that_hears_the_first_stage_late_is_told_it_ended_and_the_next_dial_links()
    {
        let told = Arc::new(Notify::new());
        let heard = told.clone();
        run(
            move |remote, _events, addr, me, peer| {
                Box::pin(dials_again_after_the_limit(remote, addr, me, peer, told))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(hears_late_then_links(
                    remote, events, proxy, me, peer, heard,
                ))
            },
        )
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_dial_whose_key_exchange_gets_no_answer_ends_and_its_caller_is_told() {
        run(
            |remote, _events, addr, me, peer| Box::pin(dials(remote, addr, me, peer)),
            |remote, events, proxy, me, peer| {
                Box::pin(accepts_and_hears_nothing(remote, events, proxy, me, peer))
            },
        )
        .await;
    }

    /// The responder sends no refusal of its own, as an end from an earlier release.
    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_responder_that_refuses_nothing_takes_the_diallers_refusal_and_the_next_dial_links() {
        let told = Arc::new(Notify::new());
        let heard = told.clone();
        run_with_a_responder_that_refuses_nothing(
            move |remote, _events, addr, me, peer| {
                Box::pin(dials_again_after_the_limit(remote, addr, me, peer, told))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(hears_late_then_links(
                    remote, events, proxy, me, peer, heard,
                ))
            },
        )
        .await;
    }
}
