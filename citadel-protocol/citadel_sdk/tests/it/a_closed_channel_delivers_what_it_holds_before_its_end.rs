#![cfg(not(target_family = "wasm"))]
//! A P2P channel whose peer disconnected delivers every message that reached it first, in order,
//! and only then ends.
//!
//! The channel's receive half and the messenger beneath it both checked the connection's
//! `is_active` before reading, so once the end was processed a reader saw end-of-stream at once,
//! with the peer's last messages still queued behind the check. Here the sender sends a burst,
//! then closes with a reason: the lane carries the reason behind the burst and waits for the
//! peer's acknowledgement, so the burst has reached the receiver before the `Disconnect` is sent.
//! The receiver reads nothing until it has heard the end, then reads everything.
//!
//! Ordering is by events and barriers, never by sleeps.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::dials::DEADLINE;
    use crate::group::{register_connect_and_befriend, Events};
    use crate::lane::{hello, open_link, reason_for_end_of, run_pair};
    use citadel_io::tokio;
    use citadel_sdk::citadel_negotiation::{RenegotiationReason, SettingId};
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::StreamExt;

    const SENT: u32 = 64;
    const BODY: usize = 512;
    const REASON: DisconnectReason = DisconnectReason::Renegotiation {
        setting: SettingId::KEY_PROFILE,
        reason: RenegotiationReason::ApplyFailed(SettingId::KEY_PROFILE),
    };

    fn message(seq: u32) -> Vec<u8> {
        let mut out = seq.to_be_bytes().to_vec();
        out.resize(BODY, 0);
        out
    }

    async fn one_end(
        remote: NodeRemote<StackedRatchet>,
        mut events: Events,
        addr: std::net::SocketAddr,
        me: String,
        peer: String,
    ) -> Result<(), NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        wait_for_peers().await;
        let mut channel =
            open_link(&remote, &target, &mut events, &me, SecurityLevel::Standard).await?;
        let connection = channel
            .connection_id()
            .expect("a P2P channel names its connection");
        let lane = channel.open_negotiation(hello(&[]))?;
        let (mut tx, mut rx) = channel.split();
        wait_for_peers().await;
        if me.starts_with("a_") {
            for seq in 0..SENT {
                tx.send(message(seq)).await?;
            }
            lane.close_with_reason(REASON, DEADLINE).await?;
        } else {
            let reason = reason_for_end_of(&mut events, connection).await;
            assert_eq!(reason, Some(REASON), "the peer acknowledged the closing");
            let mut read = 0u32;
            let ended = tokio::time::timeout(DEADLINE, async {
                while let Some(msg) = rx.next().await {
                    let seq = u32::from_be_bytes(msg.as_ref()[..4].try_into().unwrap());
                    assert_eq!(seq, read, "delivered out of order");
                    read += 1;
                }
            })
            .await;
            assert!(ended.is_ok(), "the channel never ended after {read} reads");
            assert_eq!(read, SENT, "the end discarded messages already received");
        }
        wait_for_peers().await;
        drop((tx, rx));
        conn.shutdown_kernel().await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_closed_channel_delivers_what_it_holds_before_its_end() {
        run_pair(one_end).await;
    }
}
