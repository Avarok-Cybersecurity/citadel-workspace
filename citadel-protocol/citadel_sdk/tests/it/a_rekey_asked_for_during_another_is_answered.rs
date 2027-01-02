#![cfg(not(target_family = "wasm"))]
//! A rekey asked for while another round is open and its peer does not answer starts none of its
//! own. Its caller is told that one is in progress, and so is the next: neither waits for a round
//! that may never end.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::{run, GROUP_HEADER, PATIENCE};
    use crate::common::rekeyed::rekeyed;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::localhost_link_policy;

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_rekey_asked_for_while_a_messages_round_waits_is_answered() {
        run(localhost_link_policy(), |mut conn, rig| async move {
            // Past the round that opens the connection.
            let _ = rekeyed(&conn).await?;
            let (mut tx, _rx) = conn.take_channel().unwrap().split();
            rig.proxy.withhold.arm(GROUP_HEADER.0, GROUP_HEADER.1);
            // The message's own round: the server never sees it begin.
            tx.send(SecBuffer::from(&b"message"[..])).await?;
            tokio::time::timeout(PATIENCE, rig.proxy.withhold.withheld())
                .await
                .expect("the client never wrote its message");
            for asked in 0..2 {
                let answer = tokio::time::timeout(PATIENCE, conn.rekey())
                    .await
                    .unwrap_or_else(|_| panic!("rekey {asked} was never answered"));
                assert!(matches!(answer, Ok(None)), "rekey {asked}: {answer:?}");
            }
            conn.shutdown_kernel().await
        })
        .await;
    }

    /// Asked for at once, before any round begins: each caller is answered, one with the new
    /// version, and nobody with another's answer.
    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn rekeys_asked_for_at_once_are_each_answered() {
        const CALLERS: usize = 8;
        run(localhost_link_policy(), |conn, _rig| async move {
            // Past the round that opens the connection.
            let _ = rekeyed(&conn).await?;
            for round in 0..5 {
                let asked = futures::future::join_all((0..CALLERS).map(|_| conn.rekey()));
                let answers = tokio::time::timeout(PATIENCE, asked)
                    .await
                    .unwrap_or_else(|_| panic!("round {round}: a caller was never answered"));
                assert!(answers.iter().all(Result::is_ok), "{answers:?}");
                assert!(
                    answers.iter().any(|answer| matches!(answer, Ok(Some(_)))),
                    "round {round}: no caller heard of the new version: {answers:?}"
                );
            }
            conn.shutdown_kernel().await
        })
        .await;
    }

    /// Asked for one after another: each caller hears of its own round, never of the end of the
    /// round before it, so none finds its predecessor still open.
    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn rekeys_one_after_another_each_bring_a_new_version() {
        const ROUNDS: usize = 200;
        run(localhost_link_policy(), |conn, _rig| async move {
            let mut last = rekeyed(&conn).await?;
            for round in 0..ROUNDS {
                let answer = tokio::time::timeout(PATIENCE, conn.rekey())
                    .await
                    .unwrap_or_else(|_| panic!("round {round} was never answered"));
                assert!(
                    matches!(answer, Ok(Some(version)) if version > last),
                    "round {round}: {answer:?} after version {last}"
                );
                last = answer?.unwrap_or(last);
            }
            conn.shutdown_kernel().await
        })
        .await;
    }
}
