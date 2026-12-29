use super::{adopt_exit, gateway_addresses, GatewayError};
use crate::fake_kernel::rules;
use crate::Performance;
use citadel_vpn::{IfAddr, IpNet, VPN_MTU};
#[cfg(not(target_os = "linux"))]
use {
    citadel_vpn::{Packet, Serve},
    futures::{SinkExt, StreamExt},
};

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

/// A device that a helper opened, here one end of a socket pair: what clients ask goes out of it
/// and what comes back comes in, and the other end is let go with the guard. Linux takes a TUN
/// device alone: tests/adopted_exit has one.
#[cfg(not(target_os = "linux"))]
#[tokio::test]
async fn an_adopted_device_carries_both_ways() {
    let (device, far) = std::os::unix::net::UnixDatagram::pair().unwrap();
    far.set_read_timeout(Some(std::time::Duration::from_secs(5)))
        .unwrap();
    let (serve, _guard) = adopt_exit(device.into(), VPN_MTU, Performance::Balanced).unwrap();
    let (mut requests, mut responses) = serve.split();
    let mut packet = [0u8; 20];
    packet[0] = 0x45;
    let packet = Packet(packet[..].into());
    requests.send(packet.clone()).await.unwrap();
    let mut read = [0u8; 100];
    let n = far.recv(&mut read).unwrap();
    assert!(read[..n].ends_with(&packet.0), "{:?}", &read[..n]);
    far.send(&read[..n]).unwrap();
    let back = tokio::time::timeout(std::time::Duration::from_secs(5), responses.next()).await;
    assert_eq!(back.unwrap().unwrap().unwrap(), packet);
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn a_descriptor_that_is_no_tun_device_is_refused() {
    let (other, _far) = std::os::unix::net::UnixDatagram::pair().unwrap();
    assert!(adopt_exit(other.into(), VPN_MTU, Performance::Balanced).is_err());
}
