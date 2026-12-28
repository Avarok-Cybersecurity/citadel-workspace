#![cfg(not(target_family = "wasm"))]
//! A refusal that names an exchange which ended leaves the dial its receiver made since: that
//! dial links and carries a message each way.
//!
//! The responder's answer to the first exchange is held on its way to the server. The dialler
//! ends that exchange at its limit and says so. The responder then dials, behind its own held
//! answer; let through, the answer is refused on the first exchange's ticket while the
//! responder's dial waits for its answer.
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
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::net::SocketAddr;
    use std::time::Duration;

    const FROM_THE_DIALLER: &[u8] = b"from the first dialler";
    const FROM_THE_RESPONDER: &[u8] = b"from the first responder";
    /// Long enough for a frame sent now to be on the wire.
    const ON_ITS_WAY: Duration = Duration::from_secs(2);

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

    /// Dials and is told at the limit; then accepts the peer's dial.
    async fn dials_then_is_dialled(
        remote: Remote,
        mut events: Events,
        addr: SocketAddr,
        me: String,
        peer: String,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        first_dial_ends(&target).await;
        let _ = accepts(&remote, conn.cid, &mut events, || {}).await?;
        let channel = next_channel(&mut events).await;
        says_and_hears(channel, FROM_THE_DIALLER, FROM_THE_RESPONDER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    /// Answers the dialler's stage with its own answer held on the way to the server, and is
    /// told the dialler ended the exchange at its limit. Then dials, and lets the held answer go ahead of that dial: the
    /// dialler's refusal of the ended exchange reaches this end while its own dial waits.
    async fn dials_behind_its_own_late_answer(
        remote: Remote,
        mut events: Events,
        proxy: KillableProxy,
        me: String,
        peer: String,
    ) -> Result<(), NetworkError> {
        proxy.withhold.arm(NO_FRAME.0, NO_FRAME.1);
        proxy.withhold_down.arm(NO_FRAME.0, NO_FRAME.1);
        let conn = register_connect_and_befriend(&remote, proxy.addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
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
        println!("the accept was told: {error}");
        assert!(error.contains("ended the key exchange"), "{error}");
        let dial = target.connect_to_peer_custom(settings(level()), UdpMode::Disabled, None);
        tokio::pin!(dial);
        let early = tokio::time::timeout(ON_ITS_WAY, &mut dial).await;
        assert!(early.is_err(), "the dial ended while its frames were held");
        proxy.withhold.release();
        let link = tokio::time::timeout(TOLD_WITHIN, dial)
            .await
            .expect("the dial never ended")?;
        says_and_hears(link.channel, FROM_THE_RESPONDER, FROM_THE_DIALLER).await?;
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_refusal_of_an_ended_exchange_leaves_the_dial_made_since() {
        run(
            |remote, events, addr, me, peer| {
                Box::pin(dials_then_is_dialled(remote, events, addr, me, peer))
            },
            |remote, events, proxy, me, peer| {
                Box::pin(dials_behind_its_own_late_answer(
                    remote, events, proxy, me, peer,
                ))
            },
        )
        .await;
    }
}
