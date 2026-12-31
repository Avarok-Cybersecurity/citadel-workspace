#![cfg(not(target_family = "wasm"))]
//! A group message the server has read is relayed once when its sender's stream ends before the
//! relay, ahead of what the sender sends over its next stream, and the sender is told.
//!
//! ```text
//! O creates a group with M; the server holds O's messages
//! O: sends "held"; once the server holds it, O's stream is reset and O heals
//! O: sends "after" over the new stream; the hold is released
//! M must read "held", then "after"; O is answered for both, in that order
//! ```

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::group::*;
    use crate::common::group_relay::*;
    use crate::common::held_store::{heals, managed_client, PATIENCE};
    use crate::common::link_kill::KillableProxy;
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Barrier;
    use citadel_proto::test_hooks::{
        hold_group_relays, observe_group_message_writes, slow_group_messages_from,
    };
    use citadel_sdk::prelude::*;
    use std::sync::Arc;
    use std::time::Duration;

    fn relayed_at(answer: GroupBroadcast) -> u64 {
        match answer {
            GroupBroadcast::MessageResponse {
                position: Some(position),
                delivery,
                ..
            } => {
                assert!(delivery.is_complete(), "not relayed: {delivery:?}");
                position.seq
            }
            other => panic!("not relayed: {other:?}"),
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_message_read_before_the_cut_is_relayed_before_one_sent_after_it() {
        citadel_logging::setup_log();
        citadel_sdk::test_common::TestBarrier::setup(2);
        let (server, server_addr, _server_remote) = probed_server();
        let proxy = KillableProxy::start(server_addr).await;
        let read = Arc::new(Barrier::new(2));

        let owner = {
            let read = read.clone();
            managed_client(move |remote, mut events| async move {
                let (conn, mut channel) = open_group(
                    &remote,
                    proxy.addr,
                    ("held_owner", "held_member"),
                    MessageGroupOptions::default(),
                )
                .await?;
                let mut hold = hold_group_relays(conn.cid);
                // Released, "held" still takes longer: only its turn keeps it ahead of "after".
                let _slow =
                    slow_group_messages_from(conn.cid, u64::MAX, Duration::from_millis(500));
                let mut writes = observe_group_message_writes();
                channel.send_message(SecBuffer::from(&b"held"[..])).await?;
                hold.arrived().await;
                proxy.reset();
                heals(&mut events).await;
                while writes.recv().await != Some(conn.cid) {}
                channel.send_message(SecBuffer::from(&b"after"[..])).await?;
                while writes.recv().await != Some(conn.cid) {}
                drop(hold);
                let first = relayed_at(next_send_answer(&mut channel).await);
                let second = relayed_at(next_send_answer(&mut channel).await);
                assert_eq!(second, first + 1, "answered out of order");
                read.wait().await;
                drop(channel);
                conn.shutdown_kernel().await
            })
        };
        let member = managed_client(move |remote, mut events| async move {
            let (conn, mut channel) = join_group(
                &remote,
                server_addr,
                ("held_member", "held_owner"),
                &mut events,
            )
            .await?;
            let mut seen = Vec::new();
            let reading = async {
                while seen.last().map(Vec::as_slice) != Some(b"after") {
                    if let GroupBroadcastPayload::Message { payload, .. } =
                        channel.recv().await.expect("the group channel closed")
                    {
                        seen.push(payload.as_ref().to_vec());
                    }
                }
            };
            tokio::time::timeout(PATIENCE * 2, reading)
                .await
                .expect("the member never read the last message");
            assert_eq!(seen, [b"held".to_vec(), b"after".to_vec()]);
            read.wait().await;
            drop(channel);
            conn.shutdown_kernel().await
        });
        run_pair(server, owner, member).await;
    }
}
