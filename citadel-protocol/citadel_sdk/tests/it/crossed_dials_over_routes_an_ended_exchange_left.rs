#![cfg(not(target_family = "wasm"))]
//! Two dials that cross over routes an ended exchange left behind still end with one link.
//!
//! The ends read the server as an earlier release, so the pair's first exchange stops at each
//! end's limit with no refusal and the server keeps the routes its accept forged. Then the two
//! dial each other: the higher CID first, the lower once that offer reaches it. The server
//! does not merge dials that cross over routes it holds, so each ends unanswered after its
//! wait; the dial the higher CID makes next, alone, links.
//!
//! Over a real server, with the responder behind the tests' own proxy.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::NO_FRAME;
    use crate::common::link_kill::KillableProxy;
    use crate::dials::{next_offer, settings};
    use crate::group::{register_connect_and_befriend, Events};
    use crate::unanswered_exchange::{
        accepts, channel_of_the_peers_dial, level, refused_on, run_with_an_earlier_server,
        says_and_hears, PEER_SIGNAL, TOLD_WITHIN,
    };
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Notify;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::net::SocketAddr;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    /// A dial waits 60 s for an answer.
    const DIAL_ENDS_WITHIN: Duration = Duration::from_secs(70);

    type Remote = NodeRemote<StackedRatchet>;

    /// Dials the peer (the lower CID only once the peer's offer reached it). A crossing nobody
    /// settles ends each dial unanswered; then the higher CID dials alone.
    /// Prints how long each step took.
    async fn crosses_and_links(
        remote: &Remote,
        target: &SymmetricIdentifierHandleRef<'_, StackedRatchet>,
        events: &mut Events,
        me: &str,
        peer: &str,
    ) -> Result<(), NetworkError> {
        let pair = target.try_as_peer_connection().await?;
        let (my_cid, peer_cid) = (
            pair.get_original_session_cid(),
            pair.get_original_target_cid(),
        );
        if my_cid < peer_cid {
            let _crossing = next_offer(events).await;
        }
        let from = Instant::now();
        let dial = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let crossed = tokio::time::timeout(DIAL_ENDS_WITHIN, dial)
            .await
            .expect("the crossed dial never ended");
        println!(
            "{me}: the crossed dial ended after {:?}: linked={}",
            from.elapsed(),
            crossed.is_ok()
        );
        let channel = match crossed {
            Ok(link) => link.channel,
            Err(_) => {
                wait_for_peers().await;
                if my_cid > peer_cid {
                    target
                        .connect_to_peer_custom(settings(level()), UdpMode::Disabled, None)
                        .await?
                        .channel
                } else {
                    channel_of_the_peers_dial(remote, my_cid, events).await?
                }
            }
        };
        println!("{me}: linked {:?} after the dials crossed", from.elapsed());
        says_and_hears(channel, me.as_bytes(), peer.as_bytes()).await
    }

    async fn dials_then_crosses(
        remote: Remote,
        mut events: Events,
        addr: SocketAddr,
        me: String,
        peer: String,
        told: Arc<Notify>,
        stopped: Arc<Notify>,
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
        stopped.notified().await;
        crosses_and_links(&remote, &target, &mut events, &me, &peer).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    async fn answers_late_then_crosses(
        remote: Remote,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
        told: Arc<Notify>,
        stopped: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        proxy.withhold_down.arm(NO_FRAME.0, NO_FRAME.1);
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        let hold = || proxy.withhold_down.hold_from(PEER_SIGNAL.0, PEER_SIGNAL.1);
        let ticket = accepts(&remote, conn.cid, &mut events, hold).await?;
        proxy.withhold_down.holding().await;
        told.notified().await;
        proxy.withhold_down.release();
        let error = refused_on(&mut events, ticket).await;
        assert!(error.contains("did not answer the key exchange"), "{error}");
        stopped.notify_one();
        crosses_and_links(&remote, &target, &mut events, &me, &peer).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn dials_that_cross_over_routes_an_ended_exchange_left_link() {
        let (told, stopped) = (Arc::new(Notify::new()), Arc::new(Notify::new()));
        let (heard, peer_stopped) = (told.clone(), stopped.clone());
        run_with_an_earlier_server(
            move |remote, events, addr, me, peer| {
                Box::pin(dials_then_crosses(
                    remote,
                    events,
                    addr,
                    me,
                    peer,
                    told,
                    peer_stopped,
                ))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(answers_late_then_crosses(
                    remote, events, proxy, me, peer, heard, stopped,
                ))
            },
        )
        .await;
    }
}
