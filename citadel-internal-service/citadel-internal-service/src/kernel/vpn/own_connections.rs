//! The agent's own connections stay outside its tunnel (06 §6.4), the ones that carry the tunnel
//! among them, but for those that go through it (`own_traffic`). The SDK makes each through
//! `citadel_io::egress`, which asks `own_door`; here it is told what the tunnel does.

use std::net::IpAddr;
use std::time::{Duration, Instant};

use citadel_vpn_helper_client::restriction::Block;

use super::own_door::own;
use super::own_egress::note;

/// The agent's own connections, the tunnel's own among them.
pub(crate) trait OwnConnections: Send + 'static {
    /// Before the tunnel takes the machine's traffic.
    fn keep_outside(&self) -> Result<(), String>;
    /// The tunnel is there, on `device`, which has these `addresses`.
    fn is_up(&self, device: &str, addresses: Vec<IpAddr>);
    /// The helper refused the tunnel `keep_outside` was for.
    fn tunnel_refused(&self);
    /// A block is on with no tunnel: for `left` more, or with no clock running.
    fn blocked(&self, left: Option<Duration>);
    /// Once nothing of a tunnel's or a block's is left.
    fn let_go(&self);
}

/// What is left of a block, `said` by its helper in whole seconds, rounded down.
pub(crate) fn as_the_helper_counts(said: Duration) -> Duration {
    said + Duration::from_secs(1)
}

/// Why no tunnel can run here: its own carrier would be routed into it.
#[cfg(target_os = "linux")]
pub(crate) fn unfit() -> Option<citadel_internal_service_types::vpn::VpnFailureReason> {
    use citadel_internal_service_types::vpn::VpnFailureReason;
    match citadel_vpn_helper_client::own_sockets::kernel::cannot_bind() {
        Ok(old) => old.map(|v| VpnFailureReason::LinuxTooOld {
            major: v.major,
            minor: v.minor,
        }),
        Err(why) => {
            log::warn!(target: "citadel", "[VPN] whether the agent can bind a socket to a link: {why}");
            Some(VpnFailureReason::Unavailable)
        }
    }
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn unfit() -> Option<citadel_internal_service_types::vpn::VpnFailureReason> {
    None
}

/// This process's connections. macOS binds none: its firewall lets out the server's addresses
/// (`carriers`).
pub(crate) struct ThisProcess;

impl OwnConnections for ThisProcess {
    #[cfg(target_os = "linux")]
    fn keep_outside(&self) -> Result<(), String> {
        if let Some(why) = unfit() {
            return Err(format!("this system cannot run a tunnel: {why:?}"));
        }
        let own =
            own().ok_or("this agent did not set its own connections apart when it started")?;
        let failed = own
            .turn_on(super::own_door::way_of)
            .map_err(|e| format!("its own connections: {e}"))?;
        for why in failed {
            log::warn!(target: "citadel", "[VPN] a connection already open goes into the tunnel: {why}");
        }
        Ok(())
    }

    #[cfg(not(target_os = "linux"))]
    fn keep_outside(&self) -> Result<(), String> {
        if let Some(own) = own() {
            own.turn_on();
        }
        Ok(())
    }

    fn is_up(&self, _device: &str, addresses: Vec<IpAddr>) {
        #[cfg(target_os = "linux")]
        if let Some(own) = own() {
            own.is_up(_device);
        }
        let _changed = note(|traffic| traffic.inside(addresses));
    }

    fn tunnel_refused(&self) {
        if let Some(own) = own() {
            own.tunnel_refused();
        }
    }

    fn blocked(&self, left: Option<Duration>) {
        let _changed = note(|traffic| {
            traffic.blocked(true);
            traffic.inside(Vec::new());
        });
        let end = left.and_then(|left| Instant::now().checked_add(left));
        if let Some(own) = own() {
            own.blocked(end.map_or(Block::UntilOver, Block::Until));
        }
    }

    fn let_go(&self) {
        let _changed = note(|traffic| {
            traffic.blocked(false);
            traffic.inside(Vec::new());
        });
        #[cfg(target_os = "linux")]
        if let Some(Err(why)) = own().map(|own| own.turn_off(super::own_door::way_of)) {
            log::warn!(target: "citadel", "[VPN] a connection the tunnel had is not ended: {why}");
        }
        #[cfg(not(target_os = "linux"))]
        if let Some(own) = own() {
            own.turn_off();
        }
    }
}
