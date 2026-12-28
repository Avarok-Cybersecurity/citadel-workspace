#![cfg(not(target_family = "wasm"))]
//! When both ends of a key exchange reach its limit, each refuses it once, neither answers the
//! other's refusal or the server's, and the pair's next dial links.
//!
//! The responder's answer is held on its way to the server, so both ends wait: the dialler for
//! the answer, the responder for the last stage. The dialler's refusal is held on its way to
//! the responder, so the responder reaches its own limit too and refuses as well. Then both
//! directions are let through, and for a while the responder sends nothing more.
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
    /// Long enough for every answer to a refusal, had there been one, to be on the wire.
    const QUIET: Duration = Duration::from_secs(3);
    /// The peer signals the responder sends up to the end of the quiet time: its accept, its
    /// answer, and its one refusal.
    const SENT_BY_THE_RESPONDER: usize = 3;

    type Remote = NodeRemote<StackedRatchet>;

    /// Dials and is told at the limit; once the responder saw the quiet time out, dials again
    /// and links.
    async fn dials_twice(
        remote: Remote,
        addr: SocketAddr,
        me: String,
        peer: String,
        quiet: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        let first = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let ended = tokio::time::timeout(TOLD_WITHIN, first)
            .await
            .expect("the dial's caller was never told");
        assert!(ended.is_err(), "the first dial linked");
        quiet.notified().await;
        let again = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let link = tokio::time::timeout(TOLD_WITHIN, again)
            .await
            .expect("the second dial never ended")?;
        says_and_hears(link.channel, FROM_THE_DIALLER, FROM_THE_RESPONDER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Answers with the answer held, and with the dialler's refusal held on its way here; is
    /// told at its own limit; lets both directions through and counts what it sends.
    async fn reaches_its_own_limit_too(
        remote: Remote,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
        quiet: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        let (up, down) = (&proxy.withhold, &proxy.withhold_down);
        up.arm(NO_FRAME.0, NO_FRAME.1);
        down.arm(NO_FRAME.0, NO_FRAME.1);
        up.observe(PEER_SIGNAL.0, PEER_SIGNAL.1);
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        wait_for_peers().await;
        let before = up.seen();
        let hold = || down.hold_from(PEER_SIGNAL.0, PEER_SIGNAL.1);
        let ticket = accepts(&remote, conn.cid, &mut events, hold).await?;
        down.holding().await;
        up.hold_from(PEER_SIGNAL.0, PEER_SIGNAL.1);
        down.release();
        up.holding().await;
        // From here the dialler's refusal waits in the proxy.
        down.hold_from(PEER_SIGNAL.0, PEER_SIGNAL.1);
        let error = refused_on(&mut events, ticket).await;
        assert!(error.contains("did not answer the key exchange"), "{error}");
        down.holding().await;
        up.release();
        down.release();
        tokio::time::sleep(QUIET).await;
        assert_eq!(
            up.seen() - before,
            SENT_BY_THE_RESPONDER,
            "the responder answered a refusal"
        );
        quiet.notify_one();
        let _ = accepts(&remote, conn.cid, &mut events, || {}).await?;
        let channel = next_channel(&mut events).await;
        says_and_hears(channel, FROM_THE_RESPONDER, FROM_THE_DIALLER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn an_exchange_both_ends_ended_is_refused_once_each_and_the_next_dial_links() {
        let quiet = Arc::new(Notify::new());
        let heard = quiet.clone();
        run(
            move |remote, _events, addr, me, peer| {
                Box::pin(dials_twice(remote, addr, me, peer, heard))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(reaches_its_own_limit_too(
                    remote, events, proxy, me, peer, quiet,
                ))
            },
        )
        .await;
    }
}
