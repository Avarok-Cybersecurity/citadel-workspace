//! The way out this process gives its own connections (`citadel_io::egress`): each socket, name and
//! address is asked of `OwnTraffic` by what it is for, and on Linux each socket is kept to its side
//! ([`OwnSockets`](citadel_vpn_helper_client::own_sockets::OwnSockets)).

use std::io;
use std::net::IpAddr;
use std::os::fd::BorrowedFd;
use std::sync::OnceLock;

use citadel_io::egress::{Egress, Made, Side, Use};

use super::own_egress::{note, traffic, CAN_INCLUDE_CITADEL};
use super::own_traffic::OwnTraffic;

static SOCKETS: OnceLock<sockets::Sockets> = OnceLock::new();

/// This process's sockets, once [`install`] set them apart.
pub(super) fn own() -> Option<&'static sockets::Sockets> {
    SOCKETS.get()
}

/// Before the agent's first connection.
pub fn install() -> io::Result<()> {
    SOCKETS.get_or_init(Default::default);
    citadel_io::egress::install(Box::new(Installed))
}

/// Ends every connection that goes another way than it was made for.
pub(super) fn cut_the_changed() {
    #[cfg(target_os = "linux")]
    if let Some(Err(why)) = own().map(|own| own.ways_changed(sockets::way_of)) {
        log::error!(target: "citadel", "[VPN] a connection of Citadel's own may still go the way it did: {why}");
    }
}

struct Installed;

impl Egress for Installed {
    fn side(&self, what: Option<Use>) -> Side {
        if !CAN_INCLUDE_CITADEL {
            return Side::Outside;
        }
        if let Some(Use::Server { cid }) = what {
            let _changed = note(|traffic| traffic.signs_in(cid));
        }
        if what.is_none() && traffic(OwnTraffic::includes_citadel) {
            log::warn!(target: "citadel", "[VPN] a connection that does not say what it is for goes through the tunnel");
        }
        traffic(|traffic| traffic.side(what))
    }

    fn making(&self, side: Side, make: &mut dyn FnMut()) -> io::Result<()> {
        #[cfg(target_os = "linux")]
        if let Some(own) = own() {
            return own.making(sockets::way(side), make);
        }
        let _ = side;
        make();
        Ok(())
    }

    fn made(&self, socket: BorrowedFd<'_>, made: Made) -> io::Result<()> {
        if made.near {
            return Ok(());
        }
        let unheld = !CAN_INCLUDE_CITADEL
            && self.restricted()
            && traffic(|traffic| traffic.side(made.what)) == Side::Through;
        if unheld || traffic(|traffic| traffic.waits(made.what)) {
            return Err(io::ErrorKind::NetworkUnreachable.into());
        }
        #[cfg(target_os = "linux")]
        if let Some(own) = own() {
            let now = || sockets::way_of(&made.what);
            own.made(socket, made.what, sockets::way(made.side), now)?;
        }
        let _ = socket;
        Ok(())
    }

    fn restricted(&self) -> bool {
        own().is_some_and(|own| own.restricted())
    }

    fn hides_address_of(&self, _session_cid: u64) -> bool {
        traffic(OwnTraffic::includes_citadel)
    }

    fn offers(&self, what: Option<Use>, address: IpAddr) -> bool {
        traffic(|traffic| traffic.offers(what, address))
    }
}

#[cfg(target_os = "linux")]
mod sockets {
    use super::*;
    use citadel_vpn_helper_client::own_sockets::{OwnSockets, Way};

    pub(in crate::kernel::vpn) type Sockets = OwnSockets<Option<Use>>;

    pub(super) fn way(side: Side) -> Way {
        match side {
            Side::Outside => Way::Outside,
            Side::Through => Way::Through,
        }
    }

    pub(in crate::kernel::vpn) fn way_of(what: &Option<Use>) -> Way {
        way(traffic(|traffic| traffic.side(*what)))
    }
}
#[cfg(target_os = "linux")]
pub(super) use sockets::way_of;

/// Only whether the machine's traffic is in a tunnel or held back, which what the agent asks of
/// the network goes by.
#[cfg(not(target_os = "linux"))]
mod sockets {
    use citadel_vpn_helper_client::restriction::{Block, Restriction};
    use parking_lot::Mutex;
    use std::time::Instant;

    #[derive(Debug, Default)]
    pub(in crate::kernel::vpn) struct Sockets(Mutex<Restriction>);

    impl Sockets {
        pub(in crate::kernel::vpn) fn turn_on(&self) {
            self.0.lock().tunnel_begins();
        }

        pub(in crate::kernel::vpn) fn tunnel_refused(&self) {
            self.0.lock().tunnel_refused();
        }

        pub(in crate::kernel::vpn) fn blocked(&self, block: Block) {
            self.0.lock().blocked(block);
        }

        pub(in crate::kernel::vpn) fn turn_off(&self) {
            self.0.lock().over();
        }

        pub(super) fn restricted(&self) -> bool {
            self.0.lock().is_on(Instant::now())
        }
    }
}
