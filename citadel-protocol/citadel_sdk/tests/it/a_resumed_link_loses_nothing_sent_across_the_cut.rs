//! Reattach v3 for P2P, the link journal (`docs/plans/zero-rtt-resumption/P2P.md` §5, §6.3):
//! messages either end sent while the other's C2S session was ending are lost with it, sealed
//! into a session that ended or queued on the server for one. A link that resumes by proof keeps
//! each in its journal until the peer acknowledges it, and the resume tells each end, sealed, how
//! many the other delivered: each re-sends the rest. The application on each end reads every
//! message once, in the order sent. The journal is bounded: past its bound a send waits for the
//! peer's acknowledgements, so a burst many times the bound still arrives whole.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{login_after_local_teardown, standard, PASSWORD};
    use crate::relay_pair::park::{
        expire_server_hold, run_parked, run_parked_with, End, STEP_WITHIN,
    };
    use crate::relay_pair::resign::heal_runs_out;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::StreamExt;
    use std::sync::Arc;

    const ACROSS_THE_CUT: u8 = 5;
    const END: &[u8] = b"end";

    fn message(from: usize, n: u8) -> Vec<u8> {
        vec![from as u8, n]
    }

    async fn send_all(
        tx: &mut PeerChannelSendHalf<StackedRatchet>,
        me: usize,
    ) -> Result<(), NetworkError> {
        for n in 0..ACROSS_THE_CUT {
            tx.send(SecBuffer::from(message(me, n))).await?;
        }
        Ok(())
    }

    /// Reads the peer's messages: each once, in order, then its end marker and nothing between.
    async fn reads_each_once(rx: &mut PeerChannelRecvHalf<StackedRatchet>, peer: usize) {
        for n in 0..ACROSS_THE_CUT {
            let got = tokio::time::timeout(STEP_WITHIN, rx.next())
                .await
                .unwrap_or_else(|_| panic!("message {n} of peer {peer} never arrived"))
                .expect("the link ended");
            assert_eq!(
                got.as_ref(),
                message(peer, n).as_slice(),
                "out of order or lost"
            );
        }
        let end = tokio::time::timeout(STEP_WITHIN, rx.next())
            .await
            .expect("the end marker never arrived")
            .expect("the link ended");
        assert_eq!(end.as_ref(), END, "a message arrived twice");
    }

    async fn resigns(end: End) -> Result<(), NetworkError> {
        let (mut tx, mut rx) = (end.tx, end.rx);
        end.proxy.refuse(true);
        end.proxy.cut();
        send_all(&mut tx, 0).await?;
        wait_for_peers().await;
        // The peer wrote its messages towards this end's held session, then parked.
        wait_for_peers().await;
        end.proxy.refuse(false);
        heal_runs_out(&end.state, &end.clock).await;
        let fresh =
            login_after_local_teardown(&end.remote, &end.usernames[0], PASSWORD, standard(false))
                .await?;
        tx.send(SecBuffer::from(END)).await?;
        reads_each_once(&mut rx, 1).await;
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    async fn stays(end: End) -> Result<(), NetworkError> {
        let (cell, mut tx, mut rx) = (end.cell, end.tx, end.rx);
        wait_for_peers().await;
        send_all(&mut tx, 1).await?;
        expire_server_hold(&end.server_clock, || cell.is_parked()).await;
        wait_for_peers().await;
        reads_each_once(&mut rx, 0).await;
        tx.send(SecBuffer::from(END)).await?;
        wait_for_peers().await;
        Ok(())
    }

    /// The journal's bound in the burst test: a few frames, so the burst waits on acks often.
    const BOUND: usize = 16;
    const BURST: u16 = 300;

    fn a_small_journal(policy: &mut LinkPolicy) {
        policy.journal.max_frames = BOUND;
        policy.journal.ack_every = 1;
    }

    async fn bursts(end: End) -> Result<(), NetworkError> {
        let mut tx = end.tx;
        for n in 0..BURST {
            tx.send(SecBuffer::from(&n.to_be_bytes()[..])).await?;
        }
        wait_for_peers().await;
        Ok(())
    }

    async fn reads_the_burst(end: End) -> Result<(), NetworkError> {
        let mut rx = end.rx;
        for n in 0..BURST {
            let got = tokio::time::timeout(STEP_WITHIN, rx.next())
                .await
                .unwrap_or_else(|_| panic!("message {n} of the burst never arrived"))
                .expect("the link ended");
            assert_eq!(got.as_ref(), &n.to_be_bytes()[..]);
        }
        wait_for_peers().await;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_burst_past_the_journal_s_bound_arrives_whole() {
        run_parked_with(
            a_small_journal,
            Arc::new(|end: End| {
                Box::pin(async move {
                    match end.me {
                        0 => bursts(end).await,
                        _ => reads_the_burst(end).await,
                    }
                })
            }),
        )
        .await;
    }

    /// A link carried off a live direct route (found by looping under load, P2P.md §6): the route
    /// was bound to the session it left, so its tasks kept that session alive, the end was never
    /// reported, and the application never signed in again. Control: keep the route on the
    /// carried link, and the resigning end's heal never reports its end.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_link_carried_off_a_live_direct_route_resumes_and_loses_nothing() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                let path = end.cell.ensure_direct().await?;
                assert_eq!(
                    path,
                    P2pPath::Direct,
                    "peer {}: the link never went direct",
                    end.me
                );
                wait_for_peers().await;
                match end.me {
                    0 => resigns(end).await,
                    _ => stays(end).await,
                }
            })
        }))
        .await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn messages_sent_across_a_peer_s_sign_out_arrive_once_each_in_order() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => resigns(end).await,
                    _ => stays(end).await,
                }
            })
        }))
        .await;
    }
}
