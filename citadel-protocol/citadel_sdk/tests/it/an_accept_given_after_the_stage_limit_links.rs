#![cfg(not(target_family = "wasm"))]
//! The time a person takes to accept a dial is no part of a key exchange's limit: the limit is
//! counted from the stage a side sent, and no stage is sent before the accept.
//!
//! This guards against a limit that starts at the dial or at the offer: with one, a dial
//! accepted after 35 s would have ended at 30 s. The protocol holds nothing for the pair before
//! the accept that a limit could act on, so no change to the limit's value or condition makes
//! this fail; only a limit started earlier would.
//!
//! Over a real server.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::link_kill::KillableProxy;
    use crate::dials::{next_offer, settings};
    use crate::group::{register_connect_and_befriend, Events};
    use crate::unanswered_exchange::{accept, level, next_channel, run, says_and_hears};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::net::SocketAddr;
    use std::time::Duration;

    const FROM_THE_DIALLER: &[u8] = b"from the dialler";
    const FROM_THE_RESPONDER: &[u8] = b"from the responder";
    /// Longer than the stage limit, shorter than a dial waits for its answer.
    const A_SLOW_ACCEPT: Duration = Duration::from_secs(35);

    type Remote = NodeRemote<StackedRatchet>;

    /// Dials once; the dial links.
    async fn dials_once(
        remote: Remote,
        addr: SocketAddr,
        me: String,
        peer: String,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        let link = target
            .connect_to_peer_custom(settings(level()), UdpMode::Disabled, None)
            .await?;
        says_and_hears(link.channel, FROM_THE_DIALLER, FROM_THE_RESPONDER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Lets the offer wait longer than the stage limit, then accepts it.
    async fn accepts_slowly(
        remote: Remote,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        wait_for_peers().await;
        let offer = next_offer(&mut events).await;
        tokio::time::sleep(A_SLOW_ACCEPT).await;
        let _ = accept(&remote, conn.cid, offer).await?;
        let channel = next_channel(&mut events).await;
        says_and_hears(channel, FROM_THE_RESPONDER, FROM_THE_DIALLER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn an_accept_given_after_the_stage_limit_links() {
        run(
            |remote, _events, addr, me, peer| Box::pin(dials_once(remote, addr, me, peer)),
            |remote, events, proxy, me, peer| {
                Box::pin(accepts_slowly(remote, events, proxy, me, peer))
            },
        )
        .await;
    }
}
