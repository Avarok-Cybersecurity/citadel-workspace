#![cfg(not(target_family = "wasm"))]
//! E6, the zero-RTT redial (SWAP.md §3): between two ends at or after `SWAP_SINCE`, a resuming
//! client writes its journal's frames and its new data straight behind its resume, before the
//! server's answer, and the server reads each of them once.
//!
//! - The proxy holds the server's answer until the client has sent two frames behind its resume
//!   (its key frame and a message written while the link was down); the heal's first attempt
//!   reattaches, and the message is echoed once.
//! - The client resends from the last count the server acknowledged, which is behind what the
//!   server counted (it acknowledges every `ack_every` frames); the server drops what it already
//!   has, by count. Read twice, those frames would count twice, and the next heal, whose lost
//!   messages the server would then think it had, would lose them: each arrives once instead.
//!
//! Controls: a client that waits for the answer (`zero_rtt_with` false on the client) → the held
//! answer is never released and the first attempt fails; a server that skips nothing (`known` 0
//! in `v3::serve`) → the messages lost at the second cut never arrive.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::{next_step, run, GROUP_HEADER, PATIENCE};
    use crate::common::link_kill::Edit;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::localhost_link_policy;
    use futures::StreamExt;

    const N: usize = 12;

    async fn echo_of(rx: &mut PeerChannelRecvHalf<StackedRatchet>, sent: &str) {
        let echo = tokio::time::timeout(PATIENCE, rx.next()).await;
        let echo = echo.unwrap_or_else(|_| panic!("no echo of {sent}"));
        assert_eq!(
            String::from_utf8_lossy(echo.expect("the channel ended").as_ref()),
            sent,
            "a message arrived twice, early, or not at all"
        );
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_message_written_while_the_link_was_down_goes_ahead_of_the_answer() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            rig.proxy.tamper.arm(Edit::HoldAnswerUntil(2));
            rig.proxy.cut();
            tx.send(SecBuffer::from(&b"ahead"[..])).await?;
            assert_eq!(
                next_step(&mut rig.steps).await,
                HealStep::Reattached,
                "the first attempt did not reattach with its data sent ahead"
            );
            assert_eq!(rig.proxy.tamper.applied(), 1, "the answer was never held");
            echo_of(&mut rx, "ahead").await;
            tx.send(SecBuffer::from(&b"after"[..])).await?;
            echo_of(&mut rx, "after").await;
            conn.shutdown_kernel().await
        })
        .await;
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn what_the_server_counted_but_never_acknowledged_is_read_once() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            for i in 0..N {
                let sent = format!("d{i}");
                tx.send(SecBuffer::from(sent.as_bytes())).await?;
                echo_of(&mut rx, &sent).await;
            }
            rig.proxy.cut();
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            rig.proxy.withhold.arm(GROUP_HEADER.0, GROUP_HEADER.1);
            for i in 0..N {
                tx.send(SecBuffer::from(format!("lost{i}").as_bytes()))
                    .await?;
            }
            tokio::time::timeout(PATIENCE, rig.proxy.withhold.withheld_at_least(N))
                .await
                .expect("the link never lost its frames");
            rig.proxy.cut();
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            for i in 0..N {
                echo_of(&mut rx, &format!("lost{i}")).await;
            }
            conn.shutdown_kernel().await
        })
        .await;
    }
}
