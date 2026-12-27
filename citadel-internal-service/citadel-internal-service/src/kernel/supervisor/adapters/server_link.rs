//! `ServerLink` over the account's SDK session.

use crate::kernel::reconnect::instance::{self, Instance};
use crate::kernel::reconnect::{force, LinkState};
use crate::kernel::supervisor::ports::ServerLink;
use crate::kernel::supervisor::types::ProbeOutcome;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::info;
use citadel_sdk::prelude::{NetworkError, ProtocolRemoteExt, Ratchet, ServerProbeOutcome};
use futures::future::BoxFuture;
use futures::FutureExt;
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::Duration;

pub(super) struct KernelLink<T, R: Ratchet> {
    pub this: CitadelWorkspaceService<T, R>,
    pub cid: u64,
    /// The link the latest probe was sent on: the one a force is about.
    pub probed: Arc<Mutex<Option<Instance>>>,
}

impl<T: IOInterface + Sync, R: Ratchet> ServerLink for KernelLink<T, R> {
    /// The SDK's probe: one authenticated round trip now, not on the 15 minute keep-alive
    /// schedule. The SDK reports an error when the probe could not be sent (the session is not
    /// connected), and an error says nothing about the path: such a link is not probed.
    fn probe(&self, timeout: Duration) -> BoxFuture<'static, ProbeOutcome> {
        let (this, cid, probed) = (self.this.clone(), self.cid, self.probed.clone());
        async move {
            let up = this
                .server_connection_map
                .read()
                .get(&cid)
                .filter(|conn| conn.link == LinkState::Up)
                .map(|conn| conn.instance);
            let Some(instance) = up else {
                return ProbeOutcome::Error;
            };
            *probed.lock() = Some(instance);
            match this.remote().probe_server(cid, timeout).await {
                ServerProbeOutcome::Ok(rtt) => ProbeOutcome::Ok { rtt },
                ServerProbeOutcome::Timeout => ProbeOutcome::Timeout,
                ServerProbeOutcome::Error(err) => {
                    info!(target: "citadel::supervisor", "{cid}: the probe could not be made: {err:?}");
                    ProbeOutcome::Error
                }
            }
        }
        .boxed()
    }

    /// Asks the SDK to heal the path (`repath_session`): a managed session is reattached over a
    /// new path and keeps everything, and its heal's steps reach the supervisor and the windows
    /// (responses/link_heal.rs). A session the SDK cannot heal is abandoned locally, with no
    /// server ack, and gets the reconnect a dropped link gets: it signs in again with the stored
    /// credentials, keeps the CID, and the resume token replaces the server's stale copy. `Err`
    /// when the SDK holds no such session, or when the link is no longer the one the probes went
    /// unanswered on: the SDK acts by CID, and the link that replaced it has not been found dead.
    fn force_reconnect(&self) -> BoxFuture<'static, Result<(), String>> {
        let (this, cid, probed) = (self.this.clone(), self.cid, *self.probed.lock());
        async move {
            let probed = probed.ok_or("no probe named a link to end")?;
            let gate = this
                .server_connection_map
                .read()
                .get(&cid)
                .map(|conn| conn.handoff.clone())
                .ok_or("the session is gone")?;
            // No reconnect attempt can install a new link while this is held, so the link
            // checked is the one abandoned.
            let attempts = gate.hold_attempts().await;
            let current = this
                .server_connection_map
                .read()
                .get(&cid)
                .map(|conn| (conn.link, conn.instance));
            if !instance::probed_link_is_current(current, probed) {
                return Err(format!(
                    "the link probed ({probed:?}) is no longer the session's ({current:?})"
                ));
            }
            let repath = this.remote().repath_session(cid).await;
            if left_to_the_heal(&repath) {
                info!(target: "citadel::supervisor", "{cid}: the protocol heals the link over a new path");
                return Ok(());
            }
            info!(target: "citadel::supervisor", "{cid}: the link cannot be healed ({repath:?}); abandoning it");
            this.remote()
                .abandon_session(cid)
                .await
                .map_err(|err| format!("{err:?}"))?;
            drop(attempts);
            force::restart(&this, cid);
            Ok(())
        }
        .boxed()
    }

    fn wake_heal(&self) -> BoxFuture<'static, Result<(), String>> {
        let (this, cid) = (self.this.clone(), self.cid);
        async move {
            this.remote()
                .wake_heal(cid)
                .await
                .map_err(|err| format!("{err:?}"))
        }
        .boxed()
    }
}

/// Whether the SDK's answer to a repath leaves the link to its heal. Anything else (legacy links,
/// or no answer) leaves it to the agent: the session is abandoned and signed in again.
fn left_to_the_heal(repath: &Result<bool, NetworkError>) -> bool {
    matches!(repath, Ok(true))
}

#[cfg(test)]
mod tests {
    use super::left_to_the_heal;
    use citadel_sdk::prelude::NetworkError;

    #[test]
    fn only_a_heal_the_sdk_took_on_spares_the_session() {
        assert!(left_to_the_heal(&Ok(true)));
        assert!(
            !left_to_the_heal(&Ok(false)),
            "a legacy session is abandoned"
        );
        assert!(
            !left_to_the_heal(&Err(NetworkError::msg("no answer"))),
            "a repath that failed is no heal"
        );
    }
}
