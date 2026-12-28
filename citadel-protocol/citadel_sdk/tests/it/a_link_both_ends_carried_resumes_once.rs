//! Reattach v3 for P2P (`docs/plans/zero-rtt-resumption/P2P.md` §6.3): when both ends of a pair
//! lose their sessions, each carries the link to its next session and presents its resume. With
//! a server that routes both (as it does between two ends from `PEER_RESUME_SAFE_SINCE` on,
//! whatever it is set to), the two ends settle on one: the higher CID answers the peer's and
//! withdraws its own, the lower waits for its answer. The link runs again on both ends, once,
//! and carries a message each way; neither end is told it ended.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{login_after_local_teardown, standard, PASSWORD};
    use crate::relay_pair::park::{run_both_cut, End, STEP_WITHIN};
    use crate::relay_pair::resign::{heal_runs_out, unresumed};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use citadel_types::proto::HeldResumes;
    use futures::StreamExt;
    use std::sync::Arc;

    fn says(end: usize) -> Vec<u8> {
        format!("over the carried link, from {end}").into_bytes()
    }

    /// Loses its session with the server unreachable, signs in again carrying its link, and
    /// exchanges a message with the peer over the carried channel.
    async fn carries_and_resumes(end: End, routing: HeldResumes) -> Result<(), NetworkError> {
        end.resumes.set(routing);
        let (mut tx, mut carried) = (end.tx, end.rx);
        end.proxy.refuse(true);
        end.proxy.cut();
        wait_for_peers().await;
        heal_runs_out(&end.state, &end.clock).await;
        wait_for_peers().await;
        end.proxy.refuse(false);
        let name = &end.usernames[end.me];
        let fresh =
            login_after_local_teardown(&end.remote, name, PASSWORD, standard(false)).await?;
        tx.send(SecBuffer::from(says(end.me))).await?;
        let got = tokio::time::timeout(STEP_WITHIN, carried.next())
            .await
            .expect("nothing came over the carried link")
            .expect("the carried link ended");
        assert_eq!(got.as_ref(), says(1 - end.me).as_slice());
        assert_eq!(unresumed(&end.state), 0, "an end was told its link ended");
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    async fn resumes_once(routing: HeldResumes) {
        run_both_cut(Arc::new(move |end: End| {
            Box::pin(carries_and_resumes(end, routing))
        }))
        .await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn with_a_server_that_routes_every_resume_the_link_resumes_once() {
        resumes_once(HeldResumes::Always).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn with_a_server_that_vouches_for_holders_the_link_resumes_once() {
        resumes_once(HeldResumes::Vouched).await;
    }
}
