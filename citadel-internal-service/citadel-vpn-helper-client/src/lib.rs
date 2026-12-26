//! The agent and the VPN's privileged helper (docs/plans/vpn/06-client-os.md §6.1): the message
//! format both ends use ([`wire`]), what the greeting means for the agent's VPN support
//! ([`status`]), and, on Unix, the agent's end of the socket ([`HelperClient`]).

pub mod status;
pub mod wire;

#[cfg(target_os = "linux")]
pub mod agent_group;
/// The prompt is Linux's; what its answers mean is tested on every Unix.
#[cfg(any(target_os = "linux", all(unix, test)))]
pub mod approval;
#[cfg(unix)]
mod client;
#[cfg(unix)]
pub mod fdpass;
#[cfg(target_os = "linux")]
pub mod own_sockets;
/// Their pure half is read by the tests of every platform.
#[cfg(all(test, not(target_os = "linux")))]
mod own_sockets {
    mod kernel;
    mod links;
}

pub use status::{judge, HelperStatus};
pub use wire::{Apply, Notice, Refusal, Request, Response, Stuck, HELPER_PROTOCOL};

#[cfg(unix)]
pub use client::{status, Applied, HelperClient, HelperError};

/// Where the helper listens. Fixed by the install (the launch daemon's plist, the systemd socket
/// unit); the agent never takes another path from anyone.
pub fn socket_path() -> Option<&'static std::path::Path> {
    let path = if cfg!(target_os = "macos") {
        "/var/run/net.avarok.citadel-agent.vpn-helper.sock"
    } else if cfg!(target_os = "linux") {
        "/run/citadel-vpn-helper/helper.sock"
    } else {
        return None;
    };
    Some(std::path::Path::new(path))
}

/// The people and programs the helper answers on Linux. The package writes it and only
/// `authorize-user` adds to it: it takes no other path, so an approval reaches no other file.
pub const LINUX_CALLERS: &str = "/etc/citadel-vpn-helper/callers";

#[cfg(test)]
mod wire_tests;
