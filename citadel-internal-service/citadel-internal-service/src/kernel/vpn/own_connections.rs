//! The agent's own connections stay outside its tunnel (06 §6.4), the ones that carry the tunnel
//! among them. The SDK makes each through `citadel_io::egress`; on Linux this is what it asks.

use std::time::Duration;

/// The agent's own connections, the tunnel's own among them.
pub(crate) trait OwnConnections: Send + 'static {
    /// Before the tunnel takes the machine's traffic.
    fn keep_outside(&self) -> Result<(), String>;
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

/// Linux: made in the agent's reserved group, and bound to the machine's own link while a tunnel
/// is on.
#[cfg(target_os = "linux")]
mod linux {
    use std::io;
    use std::os::fd::BorrowedFd;
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};

    use citadel_internal_service_types::vpn::VpnFailureReason;
    use citadel_io::egress::Egress;
    use citadel_vpn_helper_client::own_sockets::{kernel::cannot_bind, OwnSockets};
    use citadel_vpn_helper_client::restriction::Block;

    static OWN: OnceLock<OwnSockets> = OnceLock::new();

    struct Installed(&'static OwnSockets);

    impl Egress for Installed {
        fn making(&self, make: &mut dyn FnMut()) -> io::Result<()> {
            self.0.making(make)
        }

        fn made(&self, socket: BorrowedFd<'_>, near: bool) -> io::Result<()> {
            self.0.made(socket, near)
        }

        fn restricted(&self) -> bool {
            self.0.restricted()
        }
    }

    /// Before the agent's first connection.
    pub fn install() -> io::Result<()> {
        citadel_io::egress::install(Box::new(Installed(OWN.get_or_init(OwnSockets::default))))
    }

    /// Why no tunnel can run here: its own carrier would be routed into it.
    pub(crate) fn unfit() -> Option<VpnFailureReason> {
        match cannot_bind() {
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

    /// Before the tunnel takes the machine's traffic.
    pub(super) fn keep_outside() -> Result<(), String> {
        if let Some(why) = unfit() {
            return Err(format!("this system cannot run a tunnel: {why:?}"));
        }
        let own = OWN
            .get()
            .ok_or("this agent did not set its own connections apart when it started")?;
        for why in own
            .turn_on()
            .map_err(|e| format!("its own connections: {e}"))?
        {
            log::warn!(target: "citadel", "[VPN] a connection already open goes into the tunnel: {why}");
        }
        Ok(())
    }

    /// A block is on with no tunnel: for `left` more, or with no clock running.
    pub(super) fn blocked(left: Option<Duration>) {
        let end = left.and_then(|left| Instant::now().checked_add(left));
        if let Some(own) = OWN.get() {
            own.blocked(end.map_or(Block::UntilOver, Block::Until));
        }
    }

    /// The helper refused the tunnel `keep_outside` was for.
    pub(super) fn tunnel_refused() {
        if let Some(own) = OWN.get() {
            own.tunnel_refused();
        }
    }

    /// Once nothing of a tunnel's or a block's is left.
    pub(super) fn let_go() {
        if let Some(own) = OWN.get() {
            own.turn_off();
        }
    }
}

#[cfg(target_os = "linux")]
pub use linux::install;
#[cfg(target_os = "linux")]
pub(crate) use linux::unfit;

#[cfg(not(target_os = "linux"))]
pub(crate) fn unfit() -> Option<citadel_internal_service_types::vpn::VpnFailureReason> {
    None
}

/// This process's connections. macOS needs nothing done: its firewall lets out the server's
/// addresses (`carriers`).
pub(crate) struct ThisProcess;

impl OwnConnections for ThisProcess {
    fn keep_outside(&self) -> Result<(), String> {
        #[cfg(target_os = "linux")]
        linux::keep_outside()?;
        Ok(())
    }

    fn tunnel_refused(&self) {
        #[cfg(target_os = "linux")]
        linux::tunnel_refused();
    }

    fn blocked(&self, _left: Option<Duration>) {
        #[cfg(target_os = "linux")]
        linux::blocked(_left);
    }

    fn let_go(&self) {
        #[cfg(target_os = "linux")]
        linux::let_go();
    }
}
