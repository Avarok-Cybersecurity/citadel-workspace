//! What an import keeps of the records it does not write (`HandoverSide::import`).

use super::manifest::Manifest;
use super::side::HandoverSide;
use super::Refusal;
use citadel_internal_service_types::AccountRecords;
use citadel_sdk::logging::error;

impl HandoverSide {
    /// Each incoming record older than this side's is given to its port, which keeps what may not
    /// be lost with it: an account's unsent messages (unsent_superseded.rs). A hand-over is all or
    /// nothing, so a refusal stops it; a mirror goes on, as it does past a record it cannot write.
    pub(super) async fn keep_superseded(
        &self,
        manifest: &Manifest,
        incoming: &AccountRecords,
        mirror: bool,
    ) -> Result<(), Refusal> {
        for record in manifest.superseded(&incoming.records) {
            let port = self.ports.iter().find(|port| port.owns(record.key));
            let (Some(bytes), Some(port)) = (&record.bytes, port) else {
                continue;
            };
            match port.superseded(record.key, bytes.clone()).await {
                Ok(()) => {}
                Err(refused) if !mirror => return Err(refused),
                Err((reason, why)) => {
                    error!(target: "citadel", "[HANDOVER] a superseded {:?} kept nothing ({reason:?}): {why}", record.key)
                }
            }
        }
        Ok(())
    }
}
