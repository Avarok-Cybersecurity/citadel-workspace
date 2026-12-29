//! Which volunteers may carry this machine's VPN. The way out is the process's: whatever else runs
//! in this process has all its connections outside.

use std::io;
use std::net::IpAddr;
use std::os::fd::BorrowedFd;

use citadel_io::egress::{Egress, Made, Side, Use};

use super::outside_own_tunnel;

const INSIDE: u64 = 0x007e_571d;

struct OneInside;

impl Egress for OneInside {
    fn side(&self, what: Option<Use>) -> Side {
        match what {
            Some(Use::Peer { peer_cid, .. }) if peer_cid == INSIDE => Side::Through,
            _ => Side::Outside,
        }
    }
    fn making(&self, _side: Side, make: &mut dyn FnMut()) -> io::Result<()> {
        make();
        Ok(())
    }
    fn made(&self, _socket: BorrowedFd<'_>, _made: Made) -> io::Result<()> {
        Ok(())
    }
    fn restricted(&self) -> bool {
        false
    }
    fn hides_address_of(&self, _session_cid: u64) -> bool {
        false
    }
    fn offers(&self, _what: Option<Use>, _address: IpAddr) -> bool {
        true
    }
}

/// Control: swap `local_cid` and `peer_cid` in `outside_own_tunnel` and the second fails.
#[test]
fn a_volunteer_reached_through_the_tunnel_does_not_carry_it() {
    citadel_io::egress::install(Box::new(OneInside)).unwrap();
    assert!(outside_own_tunnel(1, 2));
    assert!(!outside_own_tunnel(1, INSIDE));
}
