//! The agent and the VPN's privileged helper (docs/plans/vpn/06-client-os.md §6.1): the message
//! format both ends use ([`wire`]), what the greeting means for the agent's VPN support
//! ([`status`]), and, on Unix, the agent's end of the socket ([`HelperClient`]).

mod ended;
pub mod share;
#[cfg(unix)]
mod sharing;
#[cfg(unix)]
mod socket_end;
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
mod client_error;
#[cfg(unix)]
pub mod fdpass;
#[cfg(unix)]
mod once;
#[cfg(target_os = "linux")]
pub mod own_sockets;
#[cfg(any(unix, test))]
pub mod restriction;
/// Their pure half is read by the tests of every platform.
#[cfg(all(test, not(target_os = "linux")))]
mod own_sockets {
    mod kernel;
    mod links;
}

pub use status::{judge, HelperStatus};
pub use wire::{Apply, Ended, Notice, Refusal, Request, Response, Stuck, Why, HELPER_PROTOCOL};

pub use share::{CannotShare, ShareAsk, ShareFault, ShareOn, ShareSays};

#[cfg(unix)]
pub use client::{Applied, HelperClient};
#[cfg(unix)]
pub use client_error::HelperError;
#[cfg(unix)]
pub use once::{allow_on, connect_in_turn, end_heard, keep_off, status, status_in_turn};
#[cfg(unix)]
pub use sharing::{can_share, Shared, SharedEnd};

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

/// What a person runs to turn the VPN off without the page or a running agent, and to allow it on
/// again. The documents, the page and the log name these.
pub const TURN_VPN_OFF: &str = "citadel-agent --turn-vpn-off";
pub const TURN_VPN_ON: &str = "citadel-agent --turn-vpn-on";
/// What the Linux launcher runs once the agent it started has ended: says whether the computer is
/// blocked with no agent there to say it.
pub const VPN_BLOCKS: &str = "citadel-agent --vpn-blocks";

/// The people and programs the helper answers on Linux. The package writes it and only
/// `authorize-user` adds to it: it takes no other path, so an approval reaches no other file.
pub const LINUX_CALLERS: &str = "/etc/citadel-vpn-helper/callers";

#[cfg(test)]
mod wire_tests;
