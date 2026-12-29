//! The workspace's VPN advertise policy's I/O (`kernel::workspace_vpn`). Nothing is decided here.

use super::BackendTransactionManager;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::workspace_vpn::VpnAdvertisePolicy;

const POLICY_KEY: &str = "workspace_vpn/policy/v1";
#[cfg(feature = "vpn")]
const LIST_SERIAL_KEY: &str = "workspace_vpn/list_serial/v1";

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    /// The stored policy; `None` for a workspace whose admin never chose.
    pub(crate) async fn workspace_vpn_policy(
        &self,
    ) -> Result<Option<VpnAdvertisePolicy>, NetworkError> {
        self.backend_get(POLICY_KEY).await
    }

    pub(crate) async fn save_workspace_vpn_policy(
        &self,
        policy: &VpnAdvertisePolicy,
    ) -> Result<(), NetworkError> {
        self.backend_save(POLICY_KEY, policy).await
    }

    /// The serial of the last advertised list this server signed; `None` before its first.
    #[cfg(feature = "vpn")]
    pub(crate) async fn workspace_vpn_list_serial(&self) -> Result<Option<u64>, NetworkError> {
        self.backend_get(LIST_SERIAL_KEY).await
    }

    #[cfg(feature = "vpn")]
    pub(crate) async fn save_workspace_vpn_list_serial(
        &self,
        serial: u64,
    ) -> Result<(), NetworkError> {
        self.backend_save(LIST_SERIAL_KEY, &serial).await
    }
}
