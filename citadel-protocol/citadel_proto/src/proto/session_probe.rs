//! The client session's side of a liveness probe (see `proto::server_probe`).

use crate::error::NetworkError;
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::NodeResult;
use crate::proto::packet_crafter;
use crate::proto::remote::Ticket;
use crate::proto::server_probe::{ServerProbeOutcome, ServerProbeResult, PROBE};
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::Duration;
use citadel_io::{error, ErrorCode};
use citadel_types::crypto::SecurityLevel;

impl<R: Ratchet, T: PlatformOps> CitadelSession<R, T> {
    /// Sends a probe now and reports how it ended to the kernel under `ticket`, within `timeout`.
    /// Every path ends in exactly one [`NodeResult::ServerProbe`].
    pub(crate) fn probe_server(&self, ticket: Ticket, timeout: Duration) {
        let session_cid = self.session_cid.get().unwrap_or(0);
        let kernel_tx = self.kernel_tx.clone();
        let report = move |outcome: ServerProbeOutcome| {
            let result = ServerProbeResult {
                ticket,
                session_cid,
                outcome,
            };
            if kernel_tx
                .unbounded_send(NodeResult::ServerProbe(result))
                .is_err()
            {
                log::warn!(target: "citadel", "Kernel gone before a server probe's outcome could be delivered");
            }
        };
        match self.send_probe() {
            Ok(probe) => {
                let session = self.clone();
                spawn!(async move {
                    let outcome = probe.outcome(timeout).await;
                    if let ServerProbeOutcome::Ok(rtt) = outcome {
                        session.link.reach.answered_in(rtt);
                    }
                    report(outcome)
                });
            }
            Err(err) => report(ServerProbeOutcome::Error(err)),
        }
    }

    /// One round trip of this client session over whatever carries it now; `None` when it was
    /// not answered within `timeout`, or could not be sent.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) async fn round_trip(&self, timeout: Duration) -> Option<Duration> {
        match self.send_probe().ok()?.outcome(timeout).await {
            ServerProbeOutcome::Ok(rtt) => Some(rtt),
            ServerProbeOutcome::Timeout | ServerProbeOutcome::Error(_) => None,
        }
    }

    pub(crate) fn send_probe(
        &self,
    ) -> Result<crate::proto::server_probe::PendingProbe, NetworkError> {
        let session_cid = self.session_cid.get().unwrap_or(0);
        if self.is_server || !self.state.is_connected() {
            return Err(error!(ErrorCode::ServerProbeNotConnected, session_cid));
        }
        let to_primary_stream = self
            .to_primary_stream
            .clone()
            .ok_or_else(|| error!(ErrorCode::ServerProbeNotConnected, session_cid))?;
        let probe = self.server_probes.begin();
        if let Some(pinger) = inner!(self.ws_pinger).as_ref() {
            let _ = pinger.ping();
        }
        let timestamp = self.time_tracker.get_global_time_ns();
        EndpointCryptoAccessor::C2S(self.state_container.clone()).borrow_hr(None, |hr, _| {
            let packet = packet_crafter::keep_alive::craft_keep_alive_packet_with(
                hr,
                timestamp,
                SecurityLevel::Standard,
                PROBE,
                probe.nonce(),
            );
            to_primary_stream
                .unbounded_send(packet)
                .map_err(|err| error!(ErrorCode::KeepAliveSendFailed, err.to_string()))
        })??;
        Ok(probe)
    }
}
