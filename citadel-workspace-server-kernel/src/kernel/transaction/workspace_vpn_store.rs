//! The workspace's VPN advertise policy's I/O (`kernel::workspace_vpn`). Nothing is decided here.

use super::BackendTransactionManager;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::workspace_vpn::VpnAdvertisePolicy;
use citadel_workspace_types::workspace_vpn_records::VpnLendingStart;

const POLICY_KEY: &str = "workspace_vpn/policy/v1";
const RECORDS_DEFAULT_KEY: &str = "workspace_vpn/records_default/v1";
const LENDING_START_KEY: &str = "workspace_vpn/lending_start/v1";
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

    /// Whether servers that follow the workspace record by default; `None` where no admin chose.
    pub(crate) async fn workspace_vpn_records_default(&self) -> Result<Option<bool>, NetworkError> {
        self.backend_get(RECORDS_DEFAULT_KEY).await
    }

    pub(crate) async fn save_workspace_vpn_records_default(
        &self,
        on: bool,
    ) -> Result<(), NetworkError> {
        self.backend_save(RECORDS_DEFAULT_KEY, &on).await
    }

    /// What a member's sharing card starts from; `None` where no admin set it.
    pub(crate) async fn workspace_vpn_lending_start(
        &self,
    ) -> Result<Option<VpnLendingStart>, NetworkError> {
        self.backend_get(LENDING_START_KEY).await
    }

    pub(crate) async fn save_workspace_vpn_lending_start(
        &self,
        start: &VpnLendingStart,
    ) -> Result<(), NetworkError> {
        self.backend_save(LENDING_START_KEY, start).await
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
