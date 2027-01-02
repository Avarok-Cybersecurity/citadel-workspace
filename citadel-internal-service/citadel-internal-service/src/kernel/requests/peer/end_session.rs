//! Ending one removed connection at the protocol, for `Disconnect` and `DisconnectOrphan`: what
//! the protocol then holds is the verdict, not what its disconnect answered.

use super::disconnect::{disconnect_removed, DisconnectedConnection};
use super::disconnect_outcome::{session_is_live, SdkDisconnect};
use async_trait::async_trait;
use citadel_io::time::timeout;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{NetworkError, NodeRemote, ProtocolRemoteExt, Ratchet};
use std::future::Future;
use std::time::Duration;

/// A person waits for the answer, so no step of it may hang.
pub(crate) const SDK_DISCONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// The protocol's answer to a question about its sessions, or why there is none.
pub(crate) async fn asked<A>(
    question: impl Future<Output = Result<A, NetworkError>>,
) -> Result<A, String> {
    match timeout(SDK_DISCONNECT_TIMEOUT, question).await {
        Ok(answer) => answer.map_err(|err| format!("{err:?}")),
        Err(_) => Err(format!("no answer within {SDK_DISCONNECT_TIMEOUT:?}")),
    }
}

/// What is asked of the protocol about a session its disconnect left in doubt.
#[async_trait]
trait Sessions: Send + Sync {
    /// Whether it holds `cid` as a live session; `None` when it could not be asked.
    async fn is_live(&self, cid: u64) -> Option<bool>;
    /// Ends `cid` on this device alone.
    async fn abandon(&self, cid: u64) -> Result<(), String>;
}

#[async_trait]
impl<R: Ratchet> Sessions for NodeRemote<R> {
    async fn is_live(&self, cid: u64) -> Option<bool> {
        match asked(self.sessions()).await {
            Ok(sessions) => Some(session_is_live(&sessions.sessions, cid)),
            Err(err) => {
                warn!(target: "citadel", "[Disconnect] Could not ask the SDK about CID {cid}: {err}");
                None
            }
        }
    }

    async fn abandon(&self, cid: u64) -> Result<(), String> {
        asked(self.abandon_session(cid)).await
    }
}

/// A session the SDK could not end (the server is unreachable, or did not answer) is ended on this
/// device, and the outcome says that the server was not told. Its error is not the verdict: a
/// disconnect can report a failure for a session that is already ending, and so can an abandon.
/// One the server did answer may be held a moment longer: the abandon waits until it is let go.
async fn settled(sessions: &dyn Sessions, cid: u64, outcome: SdkDisconnect) -> SdkDisconnect {
    if !outcome.needs_local_end() {
        return outcome;
    }
    let outcome = outcome.settle(sessions.is_live(cid).await);
    if !outcome.needs_local_end() {
        return outcome;
    }
    let abandoned = sessions.abandon(cid).await;
    warn!(target: "citadel", "[Disconnect] Ending CID {cid} locally after {outcome:?}: {abandoned:?}");
    outcome
        .after_abandon(abandoned, SDK_DISCONNECT_TIMEOUT)
        .settle(sessions.is_live(cid).await)
}

/// Its entry has left the connection map, so a session that survives this could be reached by no
/// request: one that does is a failure. A peer's link ends with the session that carries it, so
/// only a session is ended locally.
pub(crate) async fn end<R: Ratchet>(
    remote: &NodeRemote<R>,
    disconnected: &DisconnectedConnection<R>,
) -> SdkDisconnect {
    let (cid, peer_cid) = match disconnected {
        DisconnectedConnection::C2S { cid, .. } => (*cid, None),
        DisconnectedConnection::P2P { cid, peer_cid, .. } => (*cid, Some(*peer_cid)),
    };
    let asked = disconnect_removed(remote, disconnected);
    let outcome = match timeout(SDK_DISCONNECT_TIMEOUT, asked).await {
        Ok(Ok(())) => {
            info!(target: "citadel", "[Disconnect] SDK disconnect answered for CID {cid} peer {peer_cid:?}");
            match peer_cid {
                None => SdkDisconnect::Answered,
                Some(_) => SdkDisconnect::Succeeded,
            }
        }
        Ok(Err(err)) => {
            warn!(target: "citadel", "[Disconnect] SDK disconnect failed for CID {cid} peer {peer_cid:?}: {err:?}");
            SdkDisconnect::Failed(format!("{err:?}"))
        }
        Err(_elapsed) => {
            warn!(target: "citadel", "[Disconnect] SDK disconnect timed out after {SDK_DISCONNECT_TIMEOUT:?} for CID {cid} peer {peer_cid:?}");
            SdkDisconnect::TimedOut
        }
    };
    match peer_cid {
        None => settled(remote, cid, outcome).await,
        Some(_) => outcome,
    }
}

#[cfg(test)]
#[path = "end_session_tests.rs"]
mod tests;
