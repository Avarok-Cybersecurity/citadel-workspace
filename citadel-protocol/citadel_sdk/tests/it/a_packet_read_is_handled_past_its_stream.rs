#![cfg(not(target_family = "wasm"))]
//! A packet the server has read is handled once and to its end, however the stream it came on
//! ends, and its answer goes out on the session's next stream. The client's next stream carries
//! only what the server had not read, so nothing sends that packet again.
//!
//! ```text
//! C: asks for the server's accounts; the server's store holds the read
//! the stream ends (closed, reset, or replaced while still open); C heals
//! the store answers → C has its answer, and the store was read once
//! ```
//!
//! A session that ends for good ends what it was handling.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::group::{connect, Events, PASSWORD};
    use crate::common::held_store::*;
    use crate::common::link_kill::KillableProxy;
    use citadel_io::tokio;
    use citadel_io::tokio::task::JoinSet;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{localhost_link_policy, ManualClock};
    use rstest::rstest;
    use std::future::Future;
    use std::sync::Arc;
    use std::time::Duration;

    type Answer = Result<usize, NetworkError>;

    struct Rig {
        conn: CitadelClientServerConnection<StackedRatchet>,
        remote: NodeRemote<StackedRatchet>,
        events: Events,
        proxy: KillableProxy,
        hold: StoreHold,
        server_clock: Arc<ManualClock>,
        answers: JoinSet<Answer>,
    }

    impl Rig {
        /// Asks for the server's accounts `n` times at once.
        fn ask(&mut self, n: usize) {
            for _ in 0..n {
                let (remote, cid) = (self.remote.clone(), self.conn.cid);
                let _ = self.answers.spawn(async move {
                    remote
                        .get_local_group_peers(cid, None)
                        .await
                        .map(|peers| peers.len())
                });
            }
        }

        /// The session is back on a stream, and the server reads it.
        async fn runs_again(&mut self) {
            heals(&mut self.events).await;
            read_so_far(&self.remote, self.conn.cid).await;
        }

        async fn answered(&mut self) -> Answer {
            tokio::time::timeout(PATIENCE, self.answers.join_next())
                .await
                .expect("the server never answered what it had read")
                .expect("nothing was asked")
                .unwrap()
        }
    }

    /// Runs `body` as a client signed in through a proxy, the store holding every listing.
    async fn run<F, Fut>(body: F)
    where
        F: FnOnce(Rig) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = Result<(), NetworkError>> + Send + 'static,
    {
        let (server, server_addr, hold, server_clock) = held_server();
        let proxy = KillableProxy::start(server_addr).await;
        let client = managed_client(move |remote, events| async move {
            let accept = CertVerification::SelfSignedAccepted;
            let _ = remote
                .register_with_defaults(proxy.addr, "asker", "asker", PASSWORD, accept)
                .await?;
            let conn = connect(&remote, "asker").await?;
            hold.hold(LISTS_ACCOUNTS);
            body(Rig {
                conn,
                remote: remote.clone(),
                events,
                proxy,
                hold,
                server_clock,
                answers: JoinSet::new(),
            })
            .await?;
            remote.shutdown().await
        });
        let task = async move {
            tokio::select! {
                res = server => panic!("the server ended first: {:?}", res.map(|_| ())),
                res = client => res.map(|_| ()),
            }
        };
        let result = citadel_io::time::runnable_timeout(PATIENCE * 5, task)
            .await
            .expect("the test timed out");
        assert!(result.is_ok(), "{result:?}");
    }

    #[rstest]
    #[tokio::test(flavor = "multi_thread")]
    async fn a_packet_read_is_answered_over_the_next_stream(
        #[values(StreamEnd::Closed, StreamEnd::Reset, StreamEnd::Displaced)] end: StreamEnd,
    ) {
        run(move |mut rig| async move {
            rig.ask(1);
            rig.hold.holding(1).await;
            end.end(&rig.proxy).await;
            rig.runs_again().await;
            rig.hold.release();
            rig.answered().await?;
            assert_eq!(rig.hold.held_so_far(), 1, "the packet was handled again");
            Ok(())
        })
        .await;
    }

    /// The answer is ready before there is a stream to write it on.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_packet_handled_between_two_streams_is_answered_over_the_next() {
        run(|mut rig| async move {
            rig.ask(1);
            rig.hold.holding(1).await;
            rig.proxy.refuse(true);
            rig.proxy.reset();
            tokio::time::sleep(Duration::from_millis(500)).await;
            rig.hold.release();
            tokio::time::sleep(Duration::from_millis(500)).await;
            rig.proxy.refuse(false);
            heals(&mut rig.events).await;
            rig.answered().await.map(|_| ())
        })
        .await;
    }

    /// What an ended stream left being handled counts against the bound on what the next one may
    /// add to it.
    #[tokio::test(flavor = "multi_thread")]
    async fn no_more_than_the_bound_is_handled_at_once_across_streams() {
        const BOUND: usize = 64;
        const BEYOND: usize = 8;
        run(|mut rig| async move {
            rig.ask(BOUND + BEYOND);
            rig.hold.holding(BOUND).await;
            rig.proxy.vanish();
            heals(&mut rig.events).await;
            tokio::time::sleep(Duration::from_secs(1)).await;
            assert_eq!(rig.hold.held_so_far(), BOUND, "more than the bound at once");
            rig.hold.release();
            for _ in 0..BOUND + BEYOND {
                rig.answered().await?;
            }
            assert_eq!(rig.hold.held_so_far(), BOUND + BEYOND);
            Ok(())
        })
        .await;
    }

    /// A failure while no stream runs ends the session, as one on a running stream does.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_failure_between_two_streams_ends_the_session() {
        run(|mut rig| async move {
            rig.ask(1);
            rig.hold.holding(1).await;
            rig.proxy.refuse(true);
            rig.proxy.reset();
            tokio::time::sleep(Duration::from_millis(500)).await;
            rig.hold.fail("the store is gone");
            tokio::time::sleep(Duration::from_millis(500)).await;
            rig.proxy.refuse(false);
            let ended = heal_ended(&mut rig.events).await;
            assert!(matches!(ended, HealStep::Refused { .. }), "{ended:?}");
            Ok(())
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_failure_after_the_next_stream_started_ends_the_session() {
        run(|mut rig| async move {
            rig.ask(1);
            rig.hold.holding(1).await;
            rig.proxy.reset();
            rig.runs_again().await;
            rig.hold.fail("the store is gone");
            let ended = heal_ended(&mut rig.events).await;
            assert!(matches!(ended, HealStep::Refused { .. }), "{ended:?}");
            Ok(())
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_sign_out_ends_what_was_being_handled() {
        run(|mut rig| async move {
            rig.ask(1);
            rig.hold.holding(1).await;
            rig.proxy.reset();
            rig.runs_again().await;
            rig.conn.disconnect().await?;
            rig.hold.abandoned(1).await;
            Ok(())
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_session_whose_client_never_returns_ends_what_was_being_handled() {
        run(|mut rig| async move {
            rig.ask(1);
            rig.hold.holding(1).await;
            rig.proxy.refuse(true);
            rig.proxy.reset();
            tokio::time::sleep(Duration::from_secs(1)).await;
            rig.server_clock
                .advance(localhost_link_policy().reattach_grace);
            rig.hold.abandoned(1).await;
            Ok(())
        })
        .await;
    }
}
