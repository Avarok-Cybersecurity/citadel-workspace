//! A peer link the agent itself found dead: a send on it failed, a send waited out
//! `PEER_SEND_TIMEOUT`, or its path closed.
//!
//! Only the SDK's disconnect report and the end of the read stream used to end a peer's
//! connection. A relayed link has no liveness check of its own, so a link that died quietly
//! stayed in the session's peers: ILM counted the peer as reachable and kept putting frames on
//! it, the supervisor counted it as connected and never redialled, and the sender saw "Not
//! delivered yet" for hours while the peer showed online. Now each of those failures ends that
//! connection here, which tells the supervisor (it redials, with its backoff) and the windows.
//!
//! The end names the connection the failure was on (`PeerEnd::Reported`), so a failure on a
//! connection a redial already replaced takes nothing with it.

use super::peer_ended::peer_gone;
use crate::kernel::reconnect::instance::{Instance, PeerEnd};
use crate::kernel::requests::message::PEER_SEND_TIMEOUT;
use crate::kernel::requests::peer::cleanup_reported_peer;
use crate::kernel::requests::peer::disconnect::disconnect_removed;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::{debug, warn};
use citadel_sdk::prelude::Ratchet;

/// How one send on a peer's sink went.
#[derive(Debug)]
pub(crate) enum SendOutcome<E> {
    Sent,
    Failed(E),
    TimedOut,
}

/// Why `outcome` shows the link is dead, or `None` when it does not.
pub(crate) fn dead_link<E: std::fmt::Debug>(outcome: &SendOutcome<E>) -> Option<String> {
    match outcome {
        SendOutcome::Sent => None,
        SendOutcome::Failed(err) => Some(format!("a send on it failed: {err:?}")),
        SendOutcome::TimedOut => Some(format!(
            "a send on it waited {PEER_SEND_TIMEOUT:?} and the link did not drain"
        )),
    }
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Ends `peer_cid`'s connection `instance` in `session_cid` for `why`, at the SDK too, so the
    /// redial opens a new connection instead of meeting the dead one. In a task of its own: the
    /// caller is answering a send.
    pub(crate) fn peer_link_failed(
        &self,
        session_cid: u64,
        peer_cid: u64,
        instance: Option<Instance>,
        why: String,
    ) {
        // Already ended (the user's disconnect, the SDK's report), or replaced by a redial:
        // nothing of this connection is left to end.
        let current = self
            .server_connection_map
            .read()
            .get(&session_cid)
            .and_then(|conn| conn.peers.get(&peer_cid).map(|peer| peer.instance));
        if current != Some(instance) {
            return;
        }
        let this = self.clone();
        drop(crate::rt::spawn(async move {
            let end = PeerEnd::Reported(instance);
            let Some(disconnected) =
                cleanup_reported_peer(&this.server_connection_map, session_cid, peer_cid, end)
            else {
                return;
            };
            // Now, not after the SDK is told below: the peer's next dial can arrive meanwhile.
            this.prune_cid_scoped_state(session_cid, Some(peer_cid));
            warn!(target: "citadel", "[PEER-LINK] {session_cid}: the link to {peer_cid} is dead ({why}); ended so it is dialled again");
            let told = citadel_io::time::timeout(
                PEER_SEND_TIMEOUT,
                disconnect_removed(this.remote(), &disconnected),
            )
            .await;
            match told {
                Ok(Ok(())) => {}
                Ok(Err(err)) => {
                    debug!(target: "citadel", "[PEER-LINK] {session_cid}: the SDK's end of {peer_cid}'s link: {err:?}")
                }
                Err(_) => {
                    debug!(target: "citadel", "[PEER-LINK] {session_cid}: the SDK did not end {peer_cid}'s link within {PEER_SEND_TIMEOUT:?}")
                }
            }
            if let Err(err) = peer_gone(&this, session_cid, peer_cid, disconnected).await {
                warn!(target: "citadel", "[PEER-LINK] {session_cid}: telling the windows {peer_cid} is gone failed: {err:?}");
            }
        }));
    }

    /// What a peer connection's path forwarder calls once its path closes (peer_path.rs).
    pub(crate) fn end_when_path_closes(
        &self,
        (session_cid, peer_cid): (u64, u64),
        instance: Option<Instance>,
    ) -> impl FnOnce() + Send + 'static {
        let this = self.clone();
        move || {
            let why = "its path closed".to_string();
            this.peer_link_failed(session_cid, peer_cid, instance, why);
        }
    }

    /// What it calls each time another path carries the connection. ICE moves a page's path under
    /// the channel a call sends on, so the channel does not say it (media/outbound.rs).
    pub(crate) fn tell_the_call_of_another_path(
        &self,
        (session_cid, peer_cid): (u64, u64),
        instance: Option<Instance>,
    ) -> impl Fn() + Send + 'static {
        let map = self.server_connection_map.clone();
        move || {
            let map = map.read();
            let call = map
                .get(&session_cid)
                .and_then(|conn| conn.peers.get(&peer_cid))
                .filter(|peer| peer.instance == instance)
                .and_then(|peer| peer.media.as_ref());
            if let Some(call) = call {
                call.outbound().lock().new_line();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_or_timed_out_send_is_a_dead_link_and_a_sent_one_is_not() {
        assert!(dead_link::<&str>(&SendOutcome::Sent).is_none());
        assert!(dead_link(&SendOutcome::Failed("closed")).is_some());
        assert!(dead_link::<&str>(&SendOutcome::TimedOut).is_some());
    }
}
