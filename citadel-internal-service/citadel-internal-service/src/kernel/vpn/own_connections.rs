//! The agent's own connections stay outside its tunnel (06 §6.4), the ones that carry the tunnel
//! among them. The SDK makes each through `citadel_io::egress`; on Linux this is what it asks.

/// The agent's own connections, the tunnel's own among them.
pub(crate) trait OwnConnections: Send + 'static {
    /// Before the tunnel takes the machine's traffic.
    fn keep_outside(&self) -> Result<(), String>;
    /// Once nothing of the tunnel's is left.
    fn let_go(&self);
}

/// Linux: made in the agent's reserved group, and bound to the machine's own link while a tunnel
/// is on.
#[cfg(target_os = "linux")]
mod linux {
    use std::io;
    use std::os::fd::BorrowedFd;
    use std::sync::OnceLock;

    use citadel_internal_service_types::vpn::VpnFailureReason;
    use citadel_io::egress::Egress;
    use citadel_vpn_helper_client::own_sockets::{kernel::cannot_bind, OwnSockets};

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
            self.0.is_on()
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

    /// Once nothing of the tunnel's is left.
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

    fn let_go(&self) {
        #[cfg(target_os = "linux")]
        linux::let_go();
    }
}
