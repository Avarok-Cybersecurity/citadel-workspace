//! Reattach v3 for P2P (`docs/plans/zero-rtt-resumption/P2P.md` §6): `SessionParked` is the
//! server's mark, set only when it parks a session that ended involuntarily. A peer that puts it
//! on its own `Disconnect` must not hold the other end in a park nobody will resume.
//!
//! - `a_park_mark_a_peer_sends_through_the_server_does_not_park`: the server rebuilds the peer's
//!   `Disconnect`, and a reason only it may set is not carried across: the other end ends the
//!   link and reports it, as for any peer disconnect.
//! - `a_signal_a_peer_sends_past_the_server_is_refused`: the same signal sealed under the pair's
//!   own keys and relayed as a frame, so the server never reads it. Nothing a peer seals is a
//!   server's signal: the other end refuses it, and the link runs on.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::relay_pair::park::{run_parked, End, STEP_WITHIN};
    use crate::relay_pair::resign::next;
    use citadel_io::tokio;
    use citadel_proto::test_hooks::forge::{peer_signals_refused, send_peer_signals_sealed};
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::StreamExt;
    use std::sync::Arc;
    use std::time::Duration;

    const AFTER: &[u8] = b"after the forged mark";

    /// Peer 0 ends the link with the server's park mark on its `Disconnect`.
    async fn forges_the_mark(
        remote: &NodeRemote<StackedRatchet>,
        conn: &CitadelClientServerConnection<StackedRatchet>,
        peer: &str,
    ) -> Result<(), NetworkError> {
        let target = conn.find_target(conn.cid, peer.to_string()).await?;
        let link = target.try_as_peer_connection().await?;
        let command = NodeRequest::PeerCommand(PeerCommand {
            session_cid: conn.cid,
            command: PeerSignal::Disconnect {
                peer_conn_type: link,
                disconnect_response: None,
                disconnect_token: None,
                reason: Some(DisconnectReason::SessionParked),
            },
        });
        remote.send(command).await.map(|_| ())
    }

    async fn through_the_server(end: End) -> Result<(), NetworkError> {
        if end.me == 0 {
            forges_the_mark(&end.remote, &end.conn, &end.usernames[1]).await?;
        } else {
            let _ = end
                .state
                .wait_for_p2p_disconnect_where(STEP_WITHIN, |_| true)
                .await;
            assert!(!end.cell.is_parked(), "a peer's park mark parked the link");
            let mut rx = end.rx;
            let ended = tokio::time::timeout(STEP_WITHIN, rx.next()).await;
            assert!(matches!(ended, Ok(None)), "the link did not end");
        }
        wait_for_peers().await;
        Ok(())
    }

    async fn past_the_server(end: End) -> Result<(), NetworkError> {
        let (mut tx, mut rx) = (end.tx, end.rx);
        if end.me == 0 {
            send_peer_signals_sealed(end.conn.cid);
            forges_the_mark(&end.remote, &end.conn, &end.usernames[1]).await?;
            let got = next(&mut rx, "the other end's message").await;
            assert_eq!(got.as_ref(), AFTER);
        } else {
            let cid = end.conn.cid;
            tokio::time::timeout(STEP_WITHIN, async {
                while peer_signals_refused(cid) == 0 {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            })
            .await
            .expect("the sealed signal never arrived");
            assert!(
                !end.cell.is_parked(),
                "a peer's sealed signal parked the link"
            );
            tx.send(SecBuffer::from(AFTER)).await?;
        }
        wait_for_peers().await;
        assert_eq!(
            end.state
                .p2p_disconnect_received_count
                .load(std::sync::atomic::Ordering::SeqCst),
            0,
            "the link ended"
        );
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_park_mark_a_peer_sends_through_the_server_does_not_park() {
        run_parked(Arc::new(|end: End| Box::pin(through_the_server(end)))).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_signal_a_peer_sends_past_the_server_is_refused() {
        run_parked(Arc::new(|end: End| Box::pin(past_the_server(end)))).await;
    }
}
