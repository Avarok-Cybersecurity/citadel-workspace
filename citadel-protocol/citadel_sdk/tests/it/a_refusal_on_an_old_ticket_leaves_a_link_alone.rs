#![cfg(not(target_family = "wasm"))]
//! A refusal that names the ticket of a dial or accept the pair has finished with ends nothing:
//! the link the pair holds stays up and carries a message each way.
//!
//! One end sends the refusal through the server once the link is up; the other waits until the
//! server relayed it, and only then do the two exchange messages. After one dial, the refused
//! ticket is the one the link was accepted on. After two crossed dials, both dials' tickets are
//! refused: one of them is the dial the link was not built for.
//!
//! Over a real server.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::link_kill::KillableProxy;
    use crate::dials::{channel_from, next_offer, post_connect, settings};
    use crate::group::{register_connect_and_befriend, Events};
    use crate::hand_sent_refusal::{hears_refusals, refuses};
    use crate::unanswered_exchange::{accepts, level, next_channel, run, says_and_hears};
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Notify;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::net::SocketAddr;
    use std::sync::Arc;

    const FROM_THE_DIALLER: &[u8] = b"from the dialler";
    const FROM_THE_RESPONDER: &[u8] = b"from the responder";
    type Remote = NodeRemote<StackedRatchet>;

    /// Dials, links, lets the peer refuse, waits for that refusal, then exchanges messages.
    async fn dials_and_hears_a_refusal(
        remote: Remote,
        mut events: Events,
        addr: SocketAddr,
        me: String,
        peer: String,
        linked: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        let link = target
            .connect_to_peer_custom(settings(level()), UdpMode::Disabled, None)
            .await?;
        linked.notify_one();
        hears_refusals(&mut events, 1).await;
        says_and_hears(link.channel, FROM_THE_DIALLER, FROM_THE_RESPONDER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Accepts and, once both ends hold the link, refuses the ticket it was accepted on.
    async fn accepts_then_refuses_that_ticket(
        remote: Remote,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
        peer_linked: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        let link = target.try_as_peer_connection().await?;
        wait_for_peers().await;
        let ticket = accepts(&remote, conn.cid, &mut events, || {}).await?;
        let channel = next_channel(&mut events).await;
        peer_linked.notified().await;
        refuses(&remote, conn.cid, link, ticket).await?;
        says_and_hears(channel, FROM_THE_RESPONDER, FROM_THE_DIALLER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_refusal_of_the_ticket_a_link_was_accepted_on_leaves_the_link() {
        let linked = Arc::new(Notify::new());
        let peer_linked = linked.clone();
        run(
            move |remote, events, addr, me, peer| {
                Box::pin(dials_and_hears_a_refusal(
                    remote, events, addr, me, peer, linked,
                ))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(accepts_then_refuses_that_ticket(
                    remote,
                    events,
                    proxy,
                    me,
                    peer,
                    peer_linked,
                ))
            },
        )
        .await;
    }

    /// Dials; the peer's dial crosses it. Once its dial returned the link, lets the peer refuse,
    /// waits for the two refusals, then exchanges messages.
    async fn dials_first(
        remote: Remote,
        mut events: Events,
        addr: SocketAddr,
        me: String,
        peer: String,
        linked: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        let dial = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        let channel = channel_from(Some(dial), &mut events).await;
        linked.notify_one();
        hears_refusals(&mut events, 2).await;
        says_and_hears(channel, FROM_THE_DIALLER, FROM_THE_RESPONDER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Sees the peer's dial, leaves it unanswered and dials back. Once both ends hold the one
    /// link, refuses both dials' tickets.
    async fn dials_across_then_refuses_both_tickets(
        remote: Remote,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
        peer_linked: Arc<Notify>,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        let link = target.try_as_peer_connection().await?;
        wait_for_peers().await;
        let PeerSignal::PostConnect {
            ticket_opt: Some(theirs),
            ..
        } = next_offer(&mut events).await
        else {
            panic!("an offer carries its ticket");
        };
        let dial = NodeRequest::PeerCommand(PeerCommand {
            session_cid: conn.cid,
            command: post_connect(link, level()),
        });
        let ours = remote.send(dial).await?;
        let channel = channel_from(None::<std::future::Pending<_>>, &mut events).await;
        peer_linked.notified().await;
        refuses(&remote, conn.cid, link, theirs).await?;
        refuses(&remote, conn.cid, link, ours).await?;
        says_and_hears(channel, FROM_THE_RESPONDER, FROM_THE_DIALLER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_refusal_of_either_crossed_dials_ticket_leaves_the_one_link() {
        let linked = Arc::new(Notify::new());
        let peer_linked = linked.clone();
        run(
            move |remote, events, addr, me, peer| {
                Box::pin(dials_first(remote, events, addr, me, peer, linked))
            },
            move |remote, events, proxy, me, peer| {
                Box::pin(dials_across_then_refuses_both_tickets(
                    remote,
                    events,
                    proxy,
                    me,
                    peer,
                    peer_linked,
                ))
            },
        )
        .await;
    }
}
