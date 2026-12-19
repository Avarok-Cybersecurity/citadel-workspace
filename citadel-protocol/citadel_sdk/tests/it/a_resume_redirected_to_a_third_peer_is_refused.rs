//! Reattach v3 for P2P against a relay that redirects a resume (`docs/plans/zero-rtt-resumption/
//! P2P.md` §6.3, §8): peer 0 holds parked links with peers 1 and 2, and the server sends peer 2 a
//! copy of the proof peer 0 presents to peer 1, as peer 0's. Peer 2 does hold a parked link with
//! peer 0, so the copy is answered, under that link's chain, which never issued it: refused, and
//! nothing taken by it. Peer 0's genuine resume of that link still lands after it (the server
//! holds back its confirmation until the copy has gone, so peer 2 is still parked when the copy
//! arrives, whichever link presents first), each link is joined by exactly one proof, and the
//! messages sent across the cut arrive once each, in order.
//!
//! Over a real server and real relayed links, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{
        login_after_local_teardown, server_teardown_notices, standard, PASSWORD,
    };
    use crate::relay_pair::park::expire_server_hold;
    use crate::relay_pair::resign::{heal_runs_out, next};
    use crate::relay_pair::trio::{run_trio, Linked, TrioEnd};
    use citadel_io::tokio;
    use citadel_proto::test_hooks::p2p_resume::{
        misrelay_answers, misrelay_p2p_resume, Misrelay, MisrelayAnswer,
    };
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::sync::Arc;

    const ACROSS_THE_CUT: u8 = 3;
    const AFTER: &[u8] = b"after the resume";

    async fn sends_across_the_cut(link: &mut Linked, me: usize) {
        for n in 0..ACROSS_THE_CUT {
            link.tx
                .send(SecBuffer::from(vec![me as u8, n]))
                .await
                .unwrap();
        }
    }

    /// The peer's messages sent across the cut, once each, in order, then the one after.
    async fn reads_the_peer_s(link: &mut Linked) {
        for n in 0..ACROSS_THE_CUT {
            let got = next(&mut link.rx, "a message sent across the cut").await;
            assert_eq!(
                got.as_ref(),
                &[link.peer as u8, n],
                "lost, doubled or reordered"
            );
        }
        let after = next(&mut link.rx, "the message after the resume").await;
        assert_eq!(after.as_ref(), AFTER);
    }

    async fn resigns(end: TrioEnd) -> Result<(), NetworkError> {
        let mut links = end.links;
        let third = links
            .iter()
            .find(|link| link.peer == 2)
            .map(|link| link.peer_cid)
            .expect("a link with peer 2");
        let how = Misrelay::Redirect { to: third };
        misrelay_p2p_resume(end.conn.cid, how);
        end.proxy.refuse(true);
        end.proxy.cut();
        for link in links.iter_mut() {
            sends_across_the_cut(link, end.me).await;
        }
        wait_for_peers().await;
        end.proxy.refuse(false);
        heal_runs_out(&end.state, &end.clock).await;
        let fresh =
            login_after_local_teardown(&end.remote, &end.usernames[0], PASSWORD, standard(false))
                .await?;
        for link in links.iter_mut() {
            link.tx.send(SecBuffer::from(AFTER)).await?;
        }
        for link in links.iter_mut() {
            reads_the_peer_s(link).await;
        }
        assert_eq!(
            misrelay_answers(end.conn.cid),
            vec![(how, MisrelayAnswer::Refused)],
            "the redirected copy was answered otherwise"
        );
        assert_eq!(server_teardown_notices(&end.state), 0, "a link ended");
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    async fn parks_and_resumes_once(end: TrioEnd) -> Result<(), NetworkError> {
        let mut link = end.links.into_iter().next().expect("a link with peer 0");
        let joined = link
            .cell
            .routes_joined_by_proof()
            .expect("the link resumes by proof");
        sends_across_the_cut(&mut link, end.me).await;
        let cell = link.cell.clone();
        expire_server_hold(&end.server_clock, || cell.is_parked()).await;
        wait_for_peers().await;
        link.tx.send(SecBuffer::from(AFTER)).await?;
        reads_the_peer_s(&mut link).await;
        assert_eq!(server_teardown_notices(&end.state), 0, "the link ended");
        // The resumer's confirmation and its data reach this end by different server paths, so
        // reading the data proves nothing about the unpark. `AFTER` was sent while parked, and a
        // parked link sends nothing: peer 0 reads it before this barrier only once we unparked.
        wait_for_peers().await;
        assert!(!link.cell.is_parked(), "peer {}: still parked", end.me);
        assert_eq!(
            link.cell.routes_joined_by_proof(),
            Some(joined + 1),
            "peer {}: not joined by exactly one proof",
            end.me
        );
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_resume_redirected_to_a_third_peer_is_refused_and_takes_nothing() {
        run_trio(Arc::new(|end: TrioEnd| {
            Box::pin(async move {
                match end.me {
                    0 => resigns(end).await,
                    _ => parks_and_resumes_once(end).await,
                }
            })
        }))
        .await;
    }
}
