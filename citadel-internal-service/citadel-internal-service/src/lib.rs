// The in-page agent (wasm32) compiles out the native-only callers of some
// shared helpers (updater, OS network watch, host egress); those helpers are
// dead there by design. Native builds keep the lint.
#![cfg_attr(target_arch = "wasm32", allow(dead_code))]

pub mod agent_node;
pub mod data_format;
pub mod direct_path;
#[cfg(not(target_arch = "wasm32"))]
pub mod https_client;
pub mod kernel;
#[cfg(test)]
mod link_mode_guard_tests;
pub mod path_policy;
pub(crate) mod rt;
#[cfg(not(target_arch = "wasm32"))]
pub mod stop;
#[cfg(not(target_arch = "wasm32"))]
pub mod store_lock;
pub mod stun;
pub mod telemetry;
pub mod tenant_host;
#[cfg(not(target_arch = "wasm32"))]
pub mod updater;

pub use stun::StunServers;
pub use tenant_host::TenantHostSuffix;
#[cfg(not(target_arch = "wasm32"))]
pub use updater::UpdaterConfig;

/// The group the VPN helper knows the installed agent by: the binary's first act puts it down.
#[cfg(all(feature = "vpn", target_os = "linux"))]
pub use citadel_vpn_helper_client::agent_group as vpn_agent_group;
pub use kernel::multipath::{MessengerConfig, AGENT_MESSENGER};
/// Sets the agent's own connections apart from everyone else's: a tunnel it runs for the machine
/// carries none of them but those that are to go through it.
#[cfg(all(feature = "vpn", unix))]
pub use kernel::vpn::own_door::install as keep_own_connections_apart;

/// A person's way to turn the VPN off without a running agent, and to allow it on again.
#[cfg(all(feature = "vpn", unix))]
pub mod vpn_by_hand {
    pub use crate::kernel::vpn::turn_off::{allow_on, blocks_alone, turn_off};
    pub use citadel_vpn_helper_client::{TURN_VPN_OFF, TURN_VPN_ON, VPN_BLOCKS};
}

/// The unattended VPN start-up file (`--vpn-startup`): parsed and checked here, read by the binary.
#[cfg(feature = "vpn")]
pub mod vpn_startup {
    pub use crate::kernel::vpn::startup::*;
}
pub use kernel::reconnect::policy::{ReconnectPolicy, SERVER_RECONNECT};
pub use kernel::reconnect::LOG_TARGET as RECONNECT_LOG_TARGET;
pub use kernel::supervisor::{
    Backoff, NetworkChange, NetworkHints, SupervisorPolicy, AGENT_SUPERVISOR,
};

// Re-export the browser-transfer startup sweep so the binary entrypoint
// can call it before the runtime spins up, without exposing the full
// internal `requests::file` module.
pub use kernel::apps::{
    AppNetConfig, AppSessionConfig, AuthoritySignal, HostNetAuthority, KernelGrant, PinEntry,
    PinError, PinnedServer, SessionLimits,
};
#[cfg(target_arch = "wasm32")]
pub use kernel::files::store::clear_leftovers;
pub use kernel::operator::{OperatorAnswer, OperatorRead, OperatorReads};
#[cfg(not(target_arch = "wasm32"))]
pub use kernel::requests::file::private_root::sweep_stale_browser_transfers;
pub use kernel::{BrowserTransferRoot, OsLauncher, SystemLauncher};

/// Re-exported, as the policy below is, for the binaries that build a WebSocket service.
#[cfg(feature = "websockets")]
pub use citadel_internal_service_connector::io_interface::local_owner;
/// Re-exported so the binaries that build a WebSocket service can name the
/// policy without depending on the connector crate directly.
#[cfg(feature = "websockets")]
pub use citadel_internal_service_connector::io_interface::origin_policy::OriginPolicy;
