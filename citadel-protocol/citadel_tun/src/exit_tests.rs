use super::{gateway_addresses, GatewayError};
use crate::fake_kernel::rules;
use citadel_vpn::{IfAddr, IpNet};

fn at(s: &str, prefix: u8) -> IfAddr {
    IfAddr::new(s.parse().unwrap(), prefix).unwrap()
}

/// Control: build them as `IpNet`s again (`.ok()`) and both are lost.
#[test]
fn the_gateway_is_host_1_of_the_v4_pool_and_interface_1_of_the_v6_64() {
    assert_eq!(
        gateway_addresses(&rules(false)),
        Ok(vec![at("10.77.0.1", 16)])
    );
    assert_eq!(
        gateway_addresses(&rules(true)),
        Ok(vec![at("10.77.0.1", 16), at("fd00:77::1", 64)])
    );
}

#[test]
fn a_pool_with_no_gateway_address_is_refused_rather_than_left_off() {
    let net = |s: &str, p| IpNet::new(s.parse().unwrap(), p).unwrap();
    let mut no_host = rules(false);
    no_host.v4_pool = Some(net("10.77.0.0", 32));
    assert_eq!(
        gateway_addresses(&no_host),
        Err(GatewayError::NoV4Host(net("10.77.0.0", 32)))
    );
    let mut wide = rules(false);
    wide.v6_prefix = Some(net("fd00:77::", 48));
    assert_eq!(
        gateway_addresses(&wide),
        Err(GatewayError::V6NotA64(net("fd00:77::", 48)))
    );
}
