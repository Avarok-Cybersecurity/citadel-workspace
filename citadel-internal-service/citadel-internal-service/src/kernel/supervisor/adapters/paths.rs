//! `Paths` over the SDK: re-arming a peer connection's path campaign, and rebinding the
//! node's QUIC endpoints to the current local address.

use crate::kernel::supervisor::ports::{PathError, Paths};
use crate::kernel::supervisor::types::Cid;
use crate::kernel::supervisor::Supervisors;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::info;
use citadel_sdk::prelude::Ratchet;
use futures::future::BoxFuture;
use futures::FutureExt;
use std::sync::Arc;

pub(super) struct SdkPaths<T, R: Ratchet> {
    pub this: CitadelWorkspaceService<T, R>,
    pub supervisors: Arc<Supervisors>,
    pub cid: u64,
}

impl<T: IOInterface + Sync, R: Ratchet> Paths for SdkPaths<T, R> {
    /// The SDK refuses it once the campaign has ended or the connection closed; those are
    /// refusals, not failures. (A peer on an older protocol never connects at all.)
    fn upgrade(&self, peer: Cid, restore_udp: bool) -> BoxFuture<'static, Result<(), PathError>> {
        let control = self.supervisors.path_control(self.cid, peer);
        async move {
            let control = control.ok_or(PathError::NoLink)?;
            control
                .upgrade(restore_udp)
                .map_err(|err| PathError::Refused(format!("{err:?}")))
        }
        .boxed()
    }

    fn rebind(&self) -> BoxFuture<'static, Result<(), PathError>> {
        let (this, cid) = (self.this.clone(), self.cid);
        async move {
            let report = this
                .remote()
                .rebind_local()
                .map_err(|err| PathError::Failed(format!("{err:?}")))?;
            if !(report.rebound.is_empty() && report.failed.is_empty()) {
                info!(target: "citadel::supervisor", "{cid}: rebound {} QUIC endpoint(s), {} failed", report.rebound.len(), report.failed.len());
            }
            match report.failed.first() {
                Some(failure) => Err(PathError::Failed(failure.error.clone())),
                None => Ok(()),
            }
        }
        .boxed()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_internal_service_connector::io_interface::in_memory::InMemoryInterface;
    use citadel_sdk::prelude::StackedRatchet;

    type Svc = CitadelWorkspaceService<InMemoryInterface, StackedRatchet>;

    #[tokio::test]
    async fn re_arming_a_peer_with_no_live_connection_says_it_has_none() {
        let transfers = tempfile::tempdir().unwrap();
        let (_connector, this): (_, Svc) = CitadelWorkspaceService::new_in_memory(
            crate::SERVER_RECONNECT,
            crate::BrowserTransferRoot::at(transfers.path().to_path_buf()),
            crate::kernel::requests::file::os_launcher_fake::recording(),
            citadel_sdk::prelude::CertVerification::SelfSignedAccepted,
            crate::tenant_host::for_tests(),
        );
        let paths = SdkPaths {
            supervisors: this.supervisors.clone(),
            this,
            cid: 1,
        };
        let refused = paths.upgrade(2, true).await;
        assert_eq!(refused, Err(PathError::NoLink));
    }
}
