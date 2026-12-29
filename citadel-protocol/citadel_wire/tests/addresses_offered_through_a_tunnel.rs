//! A connection through the program's tunnel offers the other end none of the machine's own
//! addresses, whichever way they are found.
#![cfg(unix)]

use std::io;
use std::net::IpAddr;
use std::os::fd::BorrowedFd;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

use citadel_io::egress::{self, Egress, Made, Side, Use};
use citadel_io::tokio;
use citadel_wire::udp_traversal::webrtc::{local_ips, AddressSource, SystemAddresses};

static HIDDEN: AtomicBool = AtomicBool::new(false);

struct Way;

impl Egress for Way {
    fn side(&self, _what: Option<Use>) -> Side {
        Side::Through
    }
    fn making(&self, _side: Side, make: &mut dyn FnMut()) -> io::Result<()> {
        make();
        Ok(())
    }
    fn made(&self, _: BorrowedFd<'_>, _: Made) -> io::Result<()> {
        Ok(())
    }
    fn restricted(&self) -> bool {
        false
    }
    fn hides_address_of(&self, _session_cid: u64) -> bool {
        false
    }
    fn offers(&self, _what: Option<Use>, address: IpAddr) -> bool {
        !HIDDEN.load(SeqCst) || address.is_loopback()
    }
}

#[tokio::test]
async fn a_connection_through_the_tunnel_names_none_of_the_machines_addresses() {
    egress::install(Box::new(Way)).unwrap();
    let its_own = |found: Vec<_>| found.iter().any(|ip: &IpAddr| !ip.is_loopback());
    let listed = || SystemAddresses.interfaces().unwrap();
    let named = listed().iter().map(|one| one.ip).collect::<Vec<_>>();
    assert!(its_own(named), "this machine has an address of its own");
    assert!(its_own(local_ips().await));

    HIDDEN.store(true, SeqCst);
    assert!(!its_own(local_ips().await));
    assert!(listed().iter().all(|one| one.loopback));
    assert_eq!(async_ip::get_internal_ipv4().await, None);
}
