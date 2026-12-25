//! The unattended VPN node: the account the start-up file names, signed in by the agent itself,
//! and the role it takes.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{Ratchet, SecBuffer};
use std::sync::Arc;

use super::startup::{Role, Startup};
use crate::kernel::CitadelWorkspaceService;

/// A start-up file and the password its `password_file` held, read by the binary.
pub struct UnattendedVpn {
    pub startup: Startup,
    pub password: SecBuffer,
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Run the start-up file's account and role once the node starts.
    pub fn with_vpn_startup(mut self, unattended: UnattendedVpn) -> Self {
        self.vpn_startup = Some(Arc::new(unattended));
        self
    }
}

/// Called as the node starts.
pub(crate) fn start<T: IOInterface + Sync, R: Ratchet>(this: &CitadelWorkspaceService<T, R>) {
    let Some(unattended) = &this.vpn_startup else {
        return;
    };
    let role = match &unattended.startup.role {
        Role::Client(client) => format!("a client of {}", client.exit),
        Role::Exit(exit) => format!("the exit {:?}", exit.label),
        Role::RelayOnly => "a relay".to_string(),
    };
    log::info!(
        target: "citadel",
        "[VPN] unattended: {} on {} as {role}",
        unattended.startup.account.username,
        unattended.startup.account.server
    );
}
