#![cfg(not(target_family = "wasm"))]
//! A disconnect left over from a pair's last connection must not end the routes the server forged
//! for its next one.
//!
//! When a link ends, each end may send its own `Disconnect` for it, each on its own C2S
//! connection, so nothing orders one end's against the other end's next dial. A redial accepted
//! before the leftover arrives has its routes forged first; the server read the leftover as
//! ending them, and refused the new connection's key exchange ("the pair has no accepted
//! connection"), so the redial waited out its timeout (CI:
//! `a_call_on_a_link_dialled_without_udp_still_starts`).
//!
//! Here the order is fixed, not raced: the accepting end holds its `Disconnect` of the first link
//! and sends it right after its accept of the redial, on the same ordered stream, so the server
//! reads it after forging the new routes and before the new connection's key exchange.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::dials::DEADLINE;
    use crate::group::{register_connect_and_befriend, Events};
    use crate::lane::{disconnect_without_reason, first_end_of, open_link, run_pair};
    use citadel_io::tokio;
    use citadel_proto::test_hooks::stale_disconnect::{
        hold_next_disconnect_until_accept, holds_a_disconnect,
    };
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::StreamExt;
    use std::time::Duration;

    async fn one_end(
        remote: NodeRemote<StackedRatchet>,
        mut events: Events,
        addr: std::net::SocketAddr,
        me: String,
        peer: String,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        let link = target.try_as_peer_connection().await?;
        let accepts = !me.starts_with("a_");
        wait_for_peers().await;

        // Kept to the end: dropping a link's halves sends a disconnect of its own.
        let first = open_link(&remote, &target, &mut events, &me, SecurityLevel::Standard).await?;
        let first_connection = first
            .connection_id()
            .expect("a P2P link names its connection");
        wait_for_peers().await;

        if accepts {
            hold_next_disconnect_until_accept(conn.cid);
            disconnect_without_reason(&remote, conn.cid, link).await?;
            tokio::time::timeout(DEADLINE, async {
                while !holds_a_disconnect(conn.cid) {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
            })
            .await
            .expect("the leftover disconnect is held");
        }
        wait_for_peers().await;
        if accepts {
            let _ = first_end_of(&mut events, first_connection).await;
        } else {
            target.disconnect().await?;
        }
        wait_for_peers().await;

        let second = open_link(&remote, &target, &mut events, &me, SecurityLevel::Standard).await?;
        assert_ne!(second.connection_id(), Some(first_connection));
        if accepts {
            assert!(
                !holds_a_disconnect(conn.cid),
                "the leftover disconnect went out after the accept"
            );
        }
        let (mut tx, mut rx) = second.split();
        tx.send(SecBuffer::from(me.as_bytes())).await?;
        let heard = tokio::time::timeout(DEADLINE, rx.next())
            .await
            .map_err(|_| NetworkError::msg(format!("{me}: no message over the next connection")))?
            .ok_or_else(|| NetworkError::msg(format!("{me}: the next connection closed")))?;
        assert_eq!(heard.as_ref(), peer.as_bytes());
        wait_for_peers().await;
        drop(first);
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_leftover_disconnect_does_not_end_the_next_connection() {
        run_pair(one_end).await;
    }
}
