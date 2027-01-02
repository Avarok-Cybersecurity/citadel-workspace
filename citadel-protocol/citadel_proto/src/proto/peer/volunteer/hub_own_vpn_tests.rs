//! Volunteers help a person whose own VPN is on, Citadel's own traffic inside it, and a person
//! with such a VPN goes on volunteering. The way out is the process's, so this needs a process of
//! its own (nextest).

use std::io;
use std::net::IpAddr;
use std::os::fd::BorrowedFd;

use citadel_io::egress::{Egress, Made, Side, Use};

use super::super::*;

/// What the program says with its VPN on and its own traffic included.
struct VpnOn;

impl Egress for VpnOn {
    fn side(&self, _what: Option<Use>) -> Side {
        Side::Through
    }
    fn making(&self, _side: Side, make: &mut dyn FnMut()) -> io::Result<()> {
        make();
        Ok(())
    }
    fn made(&self, _socket: BorrowedFd<'_>, _made: Made) -> io::Result<()> {
        Ok(())
    }
    fn restricted(&self) -> bool {
        true
    }
    fn hides_address_of(&self, _session_cid: u64) -> bool {
        true
    }
    fn offers(&self, _what: Option<Use>, address: IpAddr) -> bool {
        address.is_loopback()
    }
}

/// Control: have `forwarders_to` name nobody while `citadel_io::egress::restricted()`, and no
/// volunteer is found.
#[tokio::test]
async fn a_volunteer_carries_a_pair_and_volunteers_with_a_vpn_of_its_own_on() {
    citadel_io::egress::install(Box::new(VpnOn)).unwrap();
    local(async {
        let w = tunnel_up(Settings::First).await;
        let (mut at_a, mut at_c) = routes(&w).await;
        let (a, c) = tokio::join!(
            confirm_taken(&mut at_a, BOUND),
            confirm_taken(&mut at_c, BOUND)
        );
        assert!(a.is_ok() && c.is_ok(), "{a:?} {c:?}");
        assert!(w.b.hubs.traffic().snapshot().volunteer_forwarded.tx > 0);
    })
    .await
}
