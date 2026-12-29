use super::*;
use crate::kernel::vpn::own_connections::{OwnConnections, ThisProcess};
use crate::kernel::vpn::own_door;
use crate::kernel::vpn::own_egress::CAN_INCLUDE_CITADEL;
use citadel_io::egress::{side_of, Side, Use};
use citadel_io::egress_use::made_for;
use citadel_sdk::types::user::username_to_cid;

const APP: &str = "0a1b2c3d.app-5e6f7a8b";

/// Whatever the person chose for Citadel. Control: answer `Ok` always and, where the system
/// cannot hold it to the tunnel, the session is dialled past it.
#[test]
fn a_session_goes_through_the_vpn_or_is_refused_while_it_blocks() {
    own_door::install().unwrap();
    assert_eq!(set_apart(APP), Ok(()), "with no VPN on");
    let cid = username_to_cid(APP);
    ThisProcess.blocked(None);
    match CAN_INCLUDE_CITADEL {
        true => {
            assert_eq!(set_apart(APP), Ok(()));
            assert_eq!(side_of(Use::Server { cid }), Side::Through);
        }
        false => {
            assert_eq!(set_apart(APP), Err(Refusal::VpnOn));
            let redialled = made_for(Some(Use::Server { cid }), || {
                citadel_io::egress::bind_std_udp("0.0.0.0:0".parse().unwrap())
            });
            let refused = redialled.unwrap_err().kind();
            assert_eq!(refused, std::io::ErrorKind::NetworkUnreachable);
        }
    }
    ThisProcess.let_go();
    assert_eq!(set_apart(APP), Ok(()), "once nothing of it is left");
}
