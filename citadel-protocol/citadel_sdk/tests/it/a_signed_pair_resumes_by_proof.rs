//! Reattach v3 for P2P (`docs/plans/zero-rtt-resumption/P2P.md` §3, Issue): when both ends of a
//! managed pair signed their key exchange at protocol 0.12.16 (`P2P_RESUME_SINCE`) or later, each issues the other a
//! resumption offer over the pair's sealed coordination endpoint, and both then hold the link's
//! resumption, and its first direct route joins the link by one resume (P2P.md §5): the dialling
//! end proves, the other admits and commits. A pair whose stages are unsigned exchanges nothing
//! and goes direct as before.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::relay_pair::moves::{node, quick};
    use crate::relay_pair::pair::run_pair_built;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{server_info, wait_for_peers};
    use futures::StreamExt;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    /// Routes joined by proof, summed over both ends of the one pair a test runs.
    static JOINED: AtomicU64 = AtomicU64::new(0);

    /// How long a pair has to exchange its offers: one relayed round trip, with room.
    const OFFERS_WITHIN: Duration = Duration::from_secs(30);

    async fn resumes(cell: &P2pPathCell) -> bool {
        let deadline = tokio::time::Instant::now() + OFFERS_WITHIN;
        while tokio::time::Instant::now() < deadline {
            if cell.resumes_by_proof() {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        false
    }

    async fn one_end(signed: bool, me: usize, conn: PeerConnectSuccess<StackedRatchet>) {
        let cell = conn.channel.p2p_path_cell();
        assert_eq!(cell.ensure_direct().await.unwrap(), P2pPath::Direct);
        let (mut tx, mut rx) = conn.channel.split();
        wait_for_peers().await;
        tx.send(SecBuffer::from(&b"across"[..]))
            .await
            .expect("send");
        let got = tokio::time::timeout(OFFERS_WITHIN, rx.next())
            .await
            .expect("nothing crossed")
            .expect("the channel ended");
        assert_eq!(got.as_ref(), b"across");
        if signed {
            assert!(resumes(&cell).await, "peer {me} holds no resumption");
            let joined = cell.routes_joined_by_proof().expect("resumes by proof");
            JOINED.fetch_add(joined, Ordering::SeqCst);
        } else {
            assert_eq!(cell.stage_orders(), None, "peer {me}");
            assert!(!cell.resumes_by_proof(), "peer {me} resumes unsigned");
            assert_eq!(cell.routes_joined_by_proof(), None);
        }
        wait_for_peers().await;
        if signed {
            assert_eq!(
                JOINED.load(Ordering::SeqCst),
                1,
                "one end proved, the other committed"
            );
        }
    }

    async fn run(signed: bool) {
        run_pair_built(
            server_info::<StackedRatchet>(),
            None,
            UdpMode::Enabled,
            Arc::new(move |me, conn: PeerConnectSuccess<StackedRatchet>| {
                Box::pin(async move { one_end(signed, me, conn).await })
            }),
            Arc::new(|_, _| {}),
            move |me: usize, builder: &mut DefaultNodeBuilder| node(me, builder, signed, quick()),
        )
        .await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn both_ends_of_a_signed_pair_hold_its_resumption() {
        run(true).await;
    }

    /// The control: unsigned, no end has an identity to issue under.
    #[tokio::test(flavor = "multi_thread")]
    async fn an_unsigned_pair_exchanges_no_offers() {
        run(false).await;
    }
}
