//! Reattach v3 for P2P (`docs/plans/zero-rtt-resumption/P2P.md` §6.3): a server routes a resume
//! only to a session it told to hold that link. When both ends of a pair lose their sessions,
//! neither is holding: each carries the link to its next session and presents it. The server
//! routes neither resume and says so at once, each end's carried link ends, and the pair links
//! again by an ordinary key exchange.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{login_after_local_teardown, standard, PASSWORD};
    use crate::relay_pair::park::{run_both_cut, End, STEP_WITHIN};
    use crate::relay_pair::resign::{heal_runs_out, next, unresumed};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use citadel_types::proto::HeldResumes;
    use futures::StreamExt;
    use std::sync::Arc;
    use std::time::Duration;

    const OVER_THE_NEW_LINK: &[u8] = b"over the new link";
    /// Well inside the stage timeout an unanswered resume waits out (30s).
    const TOLD_WITHIN: Duration = Duration::from_secs(10);
    /// Long past the moment a refusal arrives (under a second), short of the stage timeout.
    const ROUTED_FOR: Duration = Duration::from_secs(5);

    /// Loses its session with the server unreachable, signs in again carrying its link, and is
    /// told at once that the link is not resumed; then links with the peer again.
    async fn carries_then_dials_again(end: End) -> Result<(), NetworkError> {
        let mut carried = end.rx;
        end.proxy.refuse(true);
        end.proxy.cut();
        wait_for_peers().await;
        heal_runs_out(&end.state, &end.clock).await;
        wait_for_peers().await;
        end.proxy.refuse(false);
        let name = &end.usernames[end.me];
        let fresh =
            login_after_local_teardown(&end.remote, name, PASSWORD, standard(false)).await?;
        let told = tokio::time::timeout(TOLD_WITHIN, carried.next()).await;
        assert!(
            told.expect("the carried link still waits for an answer")
                .is_none(),
            "the carried link went on"
        );
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert_eq!(unresumed(&end.state), 1, "one disconnect, once");
        wait_for_peers().await;
        let peer = end.usernames[1 - end.me].clone();
        let target = fresh.find_target(fresh.cid, peer).await?;
        let dial = target.connect_to_peer_custom(
            citadel_sdk::prelude::default_session_security_settings(),
            UdpMode::Disabled,
            Default::default(),
        );
        let link = tokio::time::timeout(STEP_WITHIN, dial)
            .await
            .expect("the pair never linked again")?;
        let (mut tx, mut rx) = link.channel.split();
        tx.send(SecBuffer::from(OVER_THE_NEW_LINK)).await?;
        let got = next(&mut rx, "the peer's message over the new link").await;
        assert_eq!(got.as_ref(), OVER_THE_NEW_LINK);
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    /// Under a server set to route every resume, the same order: the resume is routed, and the
    /// carried link is not ended by the server's word.
    async fn carries_and_is_routed(end: End) -> Result<(), NetworkError> {
        end.resumes.set(HeldResumes::Always);
        let mut carried = end.rx;
        end.proxy.refuse(true);
        end.proxy.cut();
        wait_for_peers().await;
        heal_runs_out(&end.state, &end.clock).await;
        wait_for_peers().await;
        end.proxy.refuse(false);
        let name = &end.usernames[end.me];
        let fresh =
            login_after_local_teardown(&end.remote, name, PASSWORD, standard(false)).await?;
        let told = tokio::time::timeout(ROUTED_FOR, carried.next()).await;
        assert!(
            told.is_err(),
            "the server ended a resume it is set to route"
        );
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_server_set_to_route_every_resume_routes_this_one_too() {
        run_both_cut(Arc::new(|end: End| Box::pin(carries_and_is_routed(end)))).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_link_carried_by_both_ends_is_ended_at_once_and_dialled_again() {
        run_both_cut(Arc::new(|end: End| Box::pin(carries_then_dials_again(end)))).await;
    }
}
