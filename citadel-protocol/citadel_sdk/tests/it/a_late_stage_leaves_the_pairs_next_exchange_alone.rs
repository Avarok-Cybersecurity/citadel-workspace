#![cfg(not(target_family = "wasm"))]
//! What is left of an exchange that ended does not disturb the pair's next one.
//!
//! Over a real server, with the responder behind the tests' own proxy, which holds the frames
//! of one direction, in order, until the test lets them through. Each pair ends with one link
//! that carries a message each way, so both ends hold the same keys.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::NO_FRAME;
    use crate::common::link_kill::KillableProxy;
    use crate::dials::settings;
    use crate::group::{register_connect_and_befriend, Events};
    use crate::unanswered_exchange::{
        accepts, level, next_channel, refused_on, run, run_with_an_earlier_server, says_and_hears,
        PEER_SIGNAL, TOLD_WITHIN,
    };
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Notify;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::net::SocketAddr;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    const FROM_THE_DIALLER: &[u8] = b"from the first dialler";
    const FROM_THE_RESPONDER: &[u8] = b"from the first responder";
    /// Long enough for a dial made now to be on the wire.
    const ON_ITS_WAY: Duration = Duration::from_secs(2);
    /// A dial waits 60 s for an answer; one the peer answers on hearing it ends well inside this.
    const ANSWERED_WITHIN: Duration = Duration::from_secs(10);

    /// What becomes of a dial made while the peer still has the ended exchange's stage to hear.
    #[derive(Clone, Copy, PartialEq, Debug)]
    enum Second {
        /// The peer heard that the exchange ended before it heard the dial.
        Links,
        /// The peer set the dial aside and declined it when its own exchange stopped.
        IsDeclined,
    }

    impl Second {
        fn answered_within(self) -> Duration {
            match self {
                Second::Links => ANSWERED_WITHIN,
                Second::IsDeclined => TOLD_WITHIN,
            }
        }

        /// What the peer's accept of the ended exchange is told.
        fn accept_is_told(self) -> &'static str {
            match self {
                Second::Links => "ended the key exchange",
                Second::IsDeclined => "did not answer the key exchange",
            }
        }
    }

    type Remote = NodeRemote<StackedRatchet>;

    /// Dials and is told its exchange got no answer.
    async fn first_dial_ends(target: &SymmetricIdentifierHandleRef<'_, StackedRatchet>) {
        let dial = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let error = tokio::time::timeout(TOLD_WITHIN, dial)
            .await
            .expect("the dial's caller was never told")
            .err()
            .expect("the dial linked with a peer that had not answered")
            .into_string();
        assert!(error.contains("did not answer the key exchange"), "{error}");
    }

    /// Dials, is told at the limit, and dials again before the peer hears the server. That
    /// second dial is answered once the peer's exchange ended; the pair ends with one link.
    async fn dials_again_before_the_late_stage(
        remote: Remote,
        addr: SocketAddr,
        me: String,
        peer: String,
        dialled_again: Arc<Notify>,
        second: Second,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        first_dial_ends(&target).await;
        let again = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        tokio::pin!(again);
        let early = tokio::time::timeout(ON_ITS_WAY, &mut again).await;
        assert!(
            early.is_err(),
            "the second dial ended while the peer heard nothing"
        );
        dialled_again.notify_one();
        let from = Instant::now();
        let answer = tokio::time::timeout(second.answered_within(), again)
            .await
            .expect("the dial that came behind the late stage was left to its timeout");
        println!("the second dial was answered after {:?}", from.elapsed());
        let link = match (second, answer) {
            (Second::Links, answer) => answer?,
            (Second::IsDeclined, Ok(_)) => panic!("the second dial linked behind the late stage"),
            (Second::IsDeclined, Err(_)) => {
                target
                    .connect_to_peer_custom(settings(level()), UdpMode::Disabled, None)
                    .await?
            }
        };
        says_and_hears(link.channel, FROM_THE_DIALLER, FROM_THE_RESPONDER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Accepts with the server's frames held from the next peer signal on. Once the dialler
    /// dialled again, hears them: the ended exchange's stage, then the second dial. Told its
    /// exchange ended, it accepts the next dial that reaches it.
    async fn hears_the_late_stage_then_the_second_dial(
        remote: Remote,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
        dialled_again: Arc<Notify>,
        second: Second,
    ) -> Result<(), NetworkError> {
        proxy.withhold_down.arm(NO_FRAME.0, NO_FRAME.1);
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        wait_for_peers().await;
        let hold = || proxy.withhold_down.hold_from(PEER_SIGNAL.0, PEER_SIGNAL.1);
        let ticket = accepts(&remote, conn.cid, &mut events, hold).await?;
        proxy.withhold_down.holding().await;
        dialled_again.notified().await;
        proxy.withhold_down.release();
        let error = refused_on(&mut events, ticket).await;
        println!("the accept was told: {error}");
        assert!(error.contains(second.accept_is_told()), "{error}");
        let _ = accepts(&remote, conn.cid, &mut events, || {}).await?;
        let channel = next_channel(&mut events).await;
        says_and_hears(channel, FROM_THE_RESPONDER, FROM_THE_DIALLER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_dial_that_comes_behind_an_ended_exchanges_stage_links() {
        let dialled_again = Arc::new(Notify::new());
        let heard = dialled_again.clone();
        let second = Second::Links;
        run(
            move |remote, _events, addr, me, peer| {
                Box::pin(dials_again_before_the_late_stage(
                    remote,
                    addr,
                    me,
                    peer,
                    dialled_again,
                    second,
                ))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(hears_the_late_stage_then_the_second_dial(
                    remote, events, proxy, me, peer, heard, second,
                ))
            },
        )
        .await;
    }

    /// The ends read the server as an earlier release, so neither refuses the ended exchange:
    /// the responder's own exchange stops at its limit, with the second dial set aside.
    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_dial_set_aside_behind_an_exchange_is_declined_when_it_stops_and_the_next_links() {
        let dialled_again = Arc::new(Notify::new());
        let heard = dialled_again.clone();
        let second = Second::IsDeclined;
        run_with_an_earlier_server(
            move |remote, _events, addr, me, peer| {
                Box::pin(dials_again_before_the_late_stage(
                    remote,
                    addr,
                    me,
                    peer,
                    dialled_again,
                    second,
                ))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(hears_the_late_stage_then_the_second_dial(
                    remote, events, proxy, me, peer, heard, second,
                ))
            },
        )
        .await;
    }
}
