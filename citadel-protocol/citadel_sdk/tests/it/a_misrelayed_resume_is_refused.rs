//! Reattach v3 for P2P against a malicious relay (`docs/plans/zero-rtt-resumption/P2P.md` §6.3,
//! §8): the server carries every step of a parked link's resume, sealed under the pair's own
//! ratchet, so all it can do is replay, alter, reflect or divert one. Here it does each beside
//! relaying the genuine resume. Every copy is refused with `ProofInvalid` (altered: its signature;
//! replayed: its attempt is spent; reflected: the resumer holds no chain under the link it names, or leaves it while its own waits)
//! or, diverted to an account the parked end holds no link with, never answered. The genuine
//! resume still lands (the link is joined by exactly one proof, not ended, not reported),
//! and the messages sent across the cut arrive once each, in order.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{
        login_after_local_teardown, server_teardown_notices, standard, PASSWORD,
    };
    use crate::relay_pair::park::{expire_server_hold, run_parked, End};
    use crate::relay_pair::resign::{heal_runs_out, joined_by_the_resume, next};
    use citadel_io::tokio;
    use citadel_proto::test_hooks::p2p_resume::{
        misrelay_answers, misrelay_p2p_resume, Misrelay, MisrelayAnswer,
    };
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::sync::Arc;

    const ACROSS_THE_CUT: u8 = 3;
    const AFTER: &[u8] = b"after the resume";

    /// Each end sends its messages across the cut, then reads the other's, once each, in order.
    async fn sends_across_the_cut(tx: &mut PeerChannelSendHalf<StackedRatchet>, me: usize) {
        for n in 0..ACROSS_THE_CUT {
            tx.send(SecBuffer::from(vec![me as u8, n])).await.unwrap();
        }
    }

    async fn reads_the_peer_s(
        rx: &mut PeerChannelRecvHalf<StackedRatchet>,
        me: usize,
    ) -> Result<(), NetworkError> {
        for n in 0..ACROSS_THE_CUT {
            let got = next(rx, "a message sent across the cut").await;
            assert_eq!(
                got.as_ref(),
                &[(1 - me) as u8, n],
                "lost, doubled or reordered"
            );
        }
        let after = next(rx, "the message after the resume").await;
        assert_eq!(after.as_ref(), AFTER);
        Ok(())
    }

    async fn resigns_under(end: End, how: Misrelay) -> Result<(), NetworkError> {
        let (mut tx, mut rx) = (end.tx, end.rx);
        misrelay_p2p_resume(end.conn.cid, how);
        end.proxy.refuse(true);
        end.proxy.cut();
        sends_across_the_cut(&mut tx, end.me).await;
        wait_for_peers().await;
        end.proxy.refuse(false);
        heal_runs_out(&end.state, &end.clock).await;
        let fresh =
            login_after_local_teardown(&end.remote, &end.usernames[0], PASSWORD, standard(false))
                .await?;
        tx.send(SecBuffer::from(AFTER)).await?;
        reads_the_peer_s(&mut rx, end.me).await?;
        let answers = misrelay_answers(end.conn.cid);
        let refused = vec![(how, MisrelayAnswer::Refused)];
        let as_expected = match how {
            // A node that holds no link with the account a copy names never answers it.
            Misrelay::Divert { .. } => answers.is_empty(),
            // It reaches a resumer whose own resume waits: the higher CID answers at once, the
            // lower leaves it, and its own lands first (`crossed_resume`).
            Misrelay::Reflect => answers.is_empty() || answers == refused,
            _ => answers == refused,
        };
        assert!(as_expected, "a copy was answered otherwise: {answers:?}");
        assert_eq!(server_teardown_notices(&end.state), 0, "the link ended");
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    async fn parks_and_resumes_once(end: End) -> Result<(), NetworkError> {
        let (cell, mut tx, mut rx) = (end.cell, end.tx, end.rx);
        sends_across_the_cut(&mut tx, end.me).await;
        expire_server_hold(&end.server_clock, || cell.is_parked()).await;
        // Read once parked: a direct join the campaign completes before the cut is not the resume's.
        let joined = cell.routes_joined_by_proof().expect("resumes by proof");
        wait_for_peers().await;
        tx.send(SecBuffer::from(AFTER)).await?;
        reads_the_peer_s(&mut rx, end.me).await?;
        assert!(!cell.is_parked(), "the resumed link is still parked");
        joined_by_the_resume(&cell, joined, "the parked end");
        assert_eq!(server_teardown_notices(&end.state), 0, "the link ended");
        wait_for_peers().await;
        Ok(())
    }

    async fn misrelayed(how: Misrelay) {
        run_parked(Arc::new(move |end: End| {
            Box::pin(async move {
                match end.me {
                    0 => resigns_under(end, how).await,
                    _ => parks_and_resumes_once(end).await,
                }
            })
        }))
        .await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_altered_resume_is_refused_and_the_genuine_one_lands() {
        misrelayed(Misrelay::Alter).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_replayed_resume_is_refused_and_the_genuine_one_lands() {
        misrelayed(Misrelay::Replay).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_resume_reflected_to_its_sender_is_refused_and_the_genuine_one_lands() {
        misrelayed(Misrelay::Reflect).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_resume_diverted_to_another_pairing_is_refused_and_the_genuine_one_lands() {
        // An account the parked end holds no link with.
        misrelayed(Misrelay::Divert { as_from: 1 }).await;
    }
}
