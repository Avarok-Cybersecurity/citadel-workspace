use super::*;

fn addr(s: &str, p: u8) -> Result<IfAddr, IpNetError> {
    IfAddr::new(s.parse().unwrap(), p)
}

#[test]
fn an_interface_address_keeps_its_host_bits_and_refuses_only_a_long_prefix() {
    let a = addr("10.99.3.1", 24).unwrap();
    assert_eq!((a.addr(), a.prefix()), ("10.99.3.1".parse().unwrap(), 24));
    assert!(addr("fd00:98::1", 64).is_ok());
    assert_eq!(
        addr("10.0.0.1", 33),
        Err(IpNetError::PrefixTooLong {
            prefix: 33,
            most: 32
        })
    );
    assert_eq!(
        addr("::1", 129),
        Err(IpNetError::PrefixTooLong {
            prefix: 129,
            most: 128
        })
    );
}

#[test]
fn its_network_is_the_address_with_the_host_bits_cleared() {
    let net = |s: &str, p| IpNet::new(s.parse().unwrap(), p).unwrap();
    assert_eq!(
        addr("10.99.3.1", 24).unwrap().network(),
        net("10.99.3.0", 24)
    );
    assert_eq!(
        addr("fd00:98::1", 64).unwrap().network(),
        net("fd00:98::", 64)
    );
    assert_eq!(
        addr("192.0.2.7", 32).unwrap().network(),
        net("192.0.2.7", 32)
    );
    assert_eq!(addr("192.0.2.7", 0).unwrap().network(), net("0.0.0.0", 0));
}
