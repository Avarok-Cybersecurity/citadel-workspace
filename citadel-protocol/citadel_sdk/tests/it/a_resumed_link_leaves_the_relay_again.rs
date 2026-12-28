//! A link resumed by proof goes on over the server relay (P2P.md §6.3), and leaves it again as a
//! new link does: both ends begin the pair's path work anew, on the coordination endpoint of the
//! sessions they are on now. It takes a direct route, its datagram channel comes back on
//! `take_restored_udp`, and either end may ask for a path again.
//!
//! Over a real server and a real direct route on this computer.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{login_after_local_teardown, standard, PASSWORD};
    use crate::relay_pair::park::{
        expire_server_hold, run_parked_with_datagrams, Datagrams, End, STEP_WITHIN,
    };
    use crate::relay_pair::resign::{heal_runs_out, next};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::StreamExt;
    use std::sync::Arc;

    /// The pair is direct, with its first datagram channel, before anything is cut.
    async fn on_a_direct_route(end: &mut End) -> UdpChannel<StackedRatchet> {
        let path = tokio::time::timeout(STEP_WITHIN, end.cell.ensure_direct())
            .await
            .expect("the first campaign never ended");
        assert_eq!(path.unwrap(), P2pPath::Direct, "peer {}", end.me);
        let first = end.datagrams.first.take().expect("UDP mode is enabled");
        first.await.expect("a direct route carries datagrams")
    }

    /// After the resume: direct again, and a datagram crosses the channel that came with it.
    async fn direct_again(
        me: usize,
        cell: &P2pPathCell,
        control: &PathControl,
        mut udp: Datagrams,
    ) {
        let path = tokio::time::timeout(STEP_WITHIN, cell.ensure_direct())
            .await
            .expect("the resumed link's path work never ended");
        assert!(
            matches!(path, Ok(P2pPath::Direct)),
            "peer {me}: the resumed link stays on {:?} ({path:?}); asked for a path: {:?}",
            cell.status(),
            control.upgrade(true)
        );
        let again = tokio::time::timeout(STEP_WITHIN, udp.later.recv())
            .await
            .expect("no datagram channel came with the new route")
            .expect("the link ended");
        let (tx, mut rx) = again.split();
        wait_for_peers().await;
        tx.unbounded_send(&b"datagram"[..]).unwrap();
        let got = tokio::time::timeout(STEP_WITHIN, rx.next())
            .await
            .expect("no datagram crossed the new route")
            .expect("the new datagram channel ended");
        assert_eq!(got.as_ref(), b"datagram", "peer {me}");
        wait_for_peers().await;
    }

    async fn resigns(mut end: End) -> Result<(), NetworkError> {
        let first = on_a_direct_route(&mut end).await;
        wait_for_peers().await;
        end.proxy.refuse(true);
        end.proxy.cut();
        wait_for_peers().await;
        end.proxy.refuse(false);
        heal_runs_out(&end.state, &end.clock).await;
        drop(first);
        let fresh =
            login_after_local_teardown(&end.remote, &end.usernames[0], PASSWORD, standard(false))
                .await?;
        end.tx.send(SecBuffer::from(&b"resumed"[..])).await?;
        direct_again(end.me, &end.cell, &end.control, end.datagrams).await;
        drop((fresh, end.rx));
        Ok(())
    }

    async fn is_resumed(mut end: End) -> Result<(), NetworkError> {
        let first = on_a_direct_route(&mut end).await;
        wait_for_peers().await;
        expire_server_hold(&end.server_clock, || end.cell.is_parked()).await;
        drop(first);
        wait_for_peers().await;
        let got = next(&mut end.rx, "the resigning end's message").await;
        assert_eq!(got.as_ref(), b"resumed");
        direct_again(end.me, &end.cell, &end.control, end.datagrams).await;
        drop(end.tx);
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_link_resumed_by_proof_goes_direct_again_with_its_datagrams() {
        run_parked_with_datagrams(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => resigns(end).await,
                    _ => is_resumed(end).await,
                }
            })
        }))
        .await;
    }
}
