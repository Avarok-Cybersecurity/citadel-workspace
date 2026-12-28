//! A server that relays no answer to a key exchange's stage within its limit refuses the exchange
//! to both ends (`unanswered_stage`). Here neither end refuses an ended exchange itself, as ends
//! from an earlier release: the dialler hears of it at the server's limit, well before any of its
//! own; the responder, which hears the stage late, gives up the exchange it answered; and the
//! pair's next dial links.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::NO_FRAME;
    use crate::dials::settings;
    use crate::group::register_connect_and_befriend;
    use crate::unanswered_exchange::{
        accepts, level, next_channel, refused_on, run_with_a_server_that_ends_exchanges,
        says_and_hears, PEER_SIGNAL,
    };
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::time::Duration;

    const SERVER_LIMIT: Duration = Duration::from_secs(2);
    /// Short of the ends' own limit (30 s).
    const TOLD_WITHIN: Duration = Duration::from_secs(15);
    const NO_ANSWER: &str = "got no answer within 2s";

    #[tokio::test(flavor = "multi_thread")]
    async fn both_ends_are_told_and_the_next_dial_links() {
        run_with_a_server_that_ends_exchanges(
            SERVER_LIMIT,
            |remote, _events, addr, me, peer| {
                Box::pin(async move {
                    let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
                    let target = conn.find_target(conn.cid, peer.clone()).await?;
                    wait_for_peers().await;
                    let dial =
                        target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
                    let ended = tokio::time::timeout(TOLD_WITHIN, dial).await;
                    let error = ended
                        .expect("the server never ended the exchange")
                        .err()
                        .expect("the dial linked with a peer that had not answered")
                        .into_string();
                    assert!(error.contains(NO_ANSWER), "ended otherwise: {error}");
                    wait_for_peers().await;
                    // The peer hears the stage, answers it, and is told.
                    wait_for_peers().await;
                    let again =
                        target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
                    let link = tokio::time::timeout(TOLD_WITHIN, again)
                        .await
                        .expect("the second dial never ended")?;
                    says_and_hears(link.channel, b"ping", b"pong").await?;
                    wait_for_peers().await;
                    conn.shutdown_kernel().await
                })
            },
            |remote, mut events, proxy, me, peer| {
                Box::pin(async move {
                    proxy.withhold_down.arm(NO_FRAME.0, NO_FRAME.1);
                    let conn =
                        register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
                    wait_for_peers().await;
                    let hold = || proxy.withhold_down.hold_from(PEER_SIGNAL.0, PEER_SIGNAL.1);
                    let first = accepts(&remote, conn.cid, &mut events, hold).await?;
                    wait_for_peers().await;
                    proxy.withhold_down.release();
                    let error = refused_on(&mut events, first).await;
                    assert!(error.contains(NO_ANSWER), "ended otherwise: {error}");
                    wait_for_peers().await;
                    let _ = accepts(&remote, conn.cid, &mut events, || {}).await?;
                    let channel = next_channel(&mut events).await;
                    says_and_hears(channel, b"pong", b"ping").await?;
                    wait_for_peers().await;
                    conn.shutdown_kernel().await
                })
            },
        )
        .await;
    }
}
