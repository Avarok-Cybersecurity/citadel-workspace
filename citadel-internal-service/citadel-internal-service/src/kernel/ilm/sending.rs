//! A send to an account's ILM, across that ILM being replaced (a reconnect starts another).
//!
//! The replaced one refuses before it stores anything (`Refused::Replaced`), so the message is
//! given once to the new one, and only once. Sends to one account wait their turn in arrival
//! order, so one retried keeps its place before those that came after it.

use super::host::Refused;
use super::registry::{IlmHost, IlmRegistry};
use citadel_internal_service_connector::messenger::CompressionHint;
use citadel_internal_service_types::SecurityLevel;
use std::sync::Arc;
use uuid::Uuid;

/// What is sent, kept whole so that it can be given to a second ILM.
pub(crate) struct Outgoing {
    pub peer_cid: u64,
    pub request_id: Uuid,
    pub message: Vec<u8>,
    pub security_level: SecurityLevel,
    pub hint: Option<CompressionHint>,
}

impl IlmRegistry {
    /// Sends `out` through `cid`'s ILM. `Err` is the reason a person is shown.
    pub(crate) async fn send(&self, cid: u64, out: Outgoing) -> Result<(), String> {
        let turn = self.turns.lock().entry(cid).or_default().clone();
        let _turn = turn.lock().await;
        // A start in progress (a reconnect) is waited for; no ILM at all is not.
        let waits = self.is_starting(cid);
        let Some(host) = self.running(cid, None, waits).await else {
            return Err(self.absent(cid));
        };
        self.send_through(cid, host, out).await
    }

    /// The send itself, from `host` on. Its caller holds the account's turn.
    pub(super) async fn send_through(
        &self,
        cid: u64,
        host: Arc<IlmHost>,
        out: Outgoing,
    ) -> Result<(), String> {
        let attempt = |host: Arc<IlmHost>, message: Vec<u8>| async move {
            host.try_send(
                out.peer_cid,
                out.request_id,
                message,
                out.security_level,
                out.hint,
            )
            .await
        };
        match attempt(host.clone(), out.message.clone()).await {
            Err(Refused::Replaced) => {
                let Some(next) = self.running(cid, Some(&host), true).await else {
                    return Err(self.absent(cid));
                };
                citadel_sdk::logging::info!(target: "citadel", "[ILM-HOST] {cid}: a send met the ILM a reconnect replaced; given to the new one");
                attempt(next, out.message)
                    .await
                    .map_err(Refused::into_reason)
            }
            other => other.map_err(Refused::into_reason),
        }
    }

    /// The account's running ILM, other than `not`. With `wait`, for one to start, at most
    /// `Pacing::replacement_wait`.
    async fn running(
        &self,
        cid: u64,
        not: Option<&Arc<IlmHost>>,
        wait: bool,
    ) -> Option<Arc<IlmHost>> {
        let other = |host: &Arc<IlmHost>| not.is_none_or(|old| !Arc::ptr_eq(old, host));
        let found = async {
            loop {
                let started = self.started.notified();
                tokio::pin!(started);
                started.as_mut().enable();
                if let Some(host) = self.get(cid).filter(other) {
                    return host;
                }
                started.await;
            }
        };
        if !wait {
            return self.get(cid).filter(other);
        }
        citadel_io::time::timeout(self.pacing.replacement_wait, found)
            .await
            .ok()
    }

    fn absent(&self, cid: u64) -> String {
        match self.start_failure(cid) {
            Some(why) => format!("Messaging could not start for session {cid}: {why}"),
            None => format!(
                "The agent hosts no messaging for session {cid}: it is not signed in with a full session"
            ),
        }
    }
}
