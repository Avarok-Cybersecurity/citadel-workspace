//! A peer connection whose rekey rounds keep failing is ended, so that a working one can be made.
//!
//! In CI (files-without-an-installed-agent, run 50457724214) nothing the installed agent sent
//! the page was acted on from one moment on. Its rounds with the page timed out at 60 s, one
//! after another, then the stale-declaration recovery reset and retried, for minutes, while
//! every message and the next file waited. The stream stayed open, so nothing ended the
//! connection, and nothing makes a new one while the old one stands. Ending it once
//! [`DEAD_AFTER_FAILED_ROUNDS`] rounds in a row have failed hands the peer back to whatever
//! reconnects it (the application's P2P reconnect, or a v3 park/resume): the same
//! `Disconnect` the application sends with `PeerRemote::disconnect`, naming this connection,
//! so a connection that has since replaced it is not ended.

use crate::proto::disconnect_tracker::DisconnectToken;
use crate::proto::peer::disconnect_request::p2p_disconnect_request;
use crate::proto::peer::peer_layer::PeerConnectionType;
use crate::proto::remote::NodeRemote;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::watch;

/// Failed rounds in a row that end a connection. One can fail for reasons that pass: the two
/// ends opening rounds at once, a frame overtaken across a path switch. A second in a row, with
/// nothing completed for at least two round deadlines (60 s each), is a link that carries
/// nothing this end sends, and retrying the round cannot change that.
pub(crate) const DEAD_AFTER_FAILED_ROUNDS: u32 = 2;

/// Resolves `true` once `failed` (the manager's `failed_rounds_in_a_row`) reaches
/// [`DEAD_AFTER_FAILED_ROUNDS`], or `false` once the manager ends first.
pub(crate) async fn until_dead(mut failed: watch::Receiver<u32>) -> bool {
    failed
        .wait_for(|in_a_row| *in_a_row >= DEAD_AFTER_FAILED_ROUNDS)
        .await
        .is_ok()
}

/// Ends the connection `token` names once its rounds have failed [`DEAD_AFTER_FAILED_ROUNDS`]
/// times in a row; returns without a word if the connection ends first.
pub(crate) async fn end_when_dead<R: Ratchet>(
    failed: watch::Receiver<u32>,
    node_remote: NodeRemote<R>,
    peer_conn_type: PeerConnectionType,
    token: Option<DisconnectToken>,
) {
    if !until_dead(failed).await {
        return;
    }
    log::warn!(target: "citadel", "Ending the connection to peer {}: {DEAD_AFTER_FAILED_ROUNDS} rekey rounds in a row failed, so nothing sent there is acted on ({token:?})",
        peer_conn_type.get_original_target_cid());
    let request = p2p_disconnect_request(peer_conn_type, token, None);
    if let Err(err) = node_remote.send(request).await {
        log::warn!(target: "citadel", "Could not end the dead connection to peer {}: {err:?}",
            peer_conn_type.get_original_target_cid());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_io::tokio;
    use std::time::Duration;

    /// Bounds a wait that should already have resolved; nothing here measures latency.
    const SETTLED: Duration = Duration::from_secs(5);

    #[tokio::test]
    async fn a_connection_is_dead_at_the_threshold_and_not_before() {
        let (failed, rounds) = watch::channel(0u32);
        let dead = tokio::spawn(until_dead(rounds));
        for in_a_row in 1..DEAD_AFTER_FAILED_ROUNDS {
            failed.send_replace(in_a_row);
            tokio::task::yield_now().await;
            assert!(!dead.is_finished(), "dead after {in_a_row} failed round(s)");
        }
        // A completed round in between starts the count again.
        failed.send_replace(0);
        tokio::task::yield_now().await;
        assert!(!dead.is_finished());
        failed.send_replace(DEAD_AFTER_FAILED_ROUNDS);
        let ended = tokio::time::timeout(SETTLED, dead).await;
        assert!(ended.expect("not dead at the threshold").unwrap());
    }

    #[tokio::test]
    async fn a_connection_that_ends_first_is_not_dead() {
        let (failed, rounds) = watch::channel(DEAD_AFTER_FAILED_ROUNDS - 1);
        let dead = tokio::spawn(until_dead(rounds));
        drop(failed);
        let ended = tokio::time::timeout(SETTLED, dead).await;
        assert!(!ended.expect("still waiting on an ended manager").unwrap());
    }
}
