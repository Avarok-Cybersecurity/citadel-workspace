use citadel_negotiation::frame::{decode, encode, HelloBoundsError, MAX_HELLO_BODY_BYTES};
use citadel_negotiation::{CapabilityBits, Hello, PeerSupport, SettingId, VpnRoles};
use proptest::prelude::*;

#[test]
fn a_hello_without_the_setting_says_off() {
    let hello = Hello::new(3, vec![(SettingId::KEY_PROFILE, CapabilityBits::IN_BAND)]);
    assert_eq!(hello.vpn_roles(), VpnRoles::OFF);
}

#[test]
fn roles_never_claim_in_band_negotiation() {
    let hello = Hello::new(3, vec![]).with_vpn_roles(VpnRoles {
        relay: true,
        server: true,
    });
    assert_eq!(hello.support_for(SettingId::VPN), PeerSupport::Legacy);
    assert!(!hello
        .bits_for(SettingId::VPN)
        .unwrap()
        .contains(CapabilityBits::IN_BAND));
}

#[test]
fn setting_off_removes_the_setting() {
    let on = Hello::new(3, vec![]).with_vpn_roles(VpnRoles {
        relay: true,
        server: false,
    });
    let off = on.with_vpn_roles(VpnRoles::OFF);
    assert_eq!(off, Hello::new(3, vec![]));
}

#[test]
fn bodies_are_appended_and_an_old_reader_ignores_them() {
    #[derive(serde::Deserialize)]
    struct HelloV1 {
        protocol: u32,
        settings: Vec<(SettingId, CapabilityBits)>,
    }
    let hello = Hello::new(3, vec![])
        .with_vpn_roles(VpnRoles {
            relay: false,
            server: true,
        })
        .with_body(SettingId::VPN, vec![1, 2, 3]);
    let bytes = encode(&hello).unwrap();
    let v1: HelloV1 = decode(&bytes).unwrap();
    assert_eq!(
        (v1.protocol, v1.settings),
        (hello.protocol, hello.settings.clone())
    );
    let read: Hello = decode(&bytes).unwrap();
    assert_eq!(read.body(SettingId::VPN), Some(&[1u8, 2, 3][..]));

    // A v1 Hello reads with no bodies.
    let v1_bytes = encode(&(3u32, Vec::<(SettingId, CapabilityBits)>::new())).unwrap();
    assert_eq!(decode::<Hello>(&v1_bytes).unwrap(), Hello::new(3, vec![]));
}

#[test]
fn oversized_bodies_are_refused_on_receipt() {
    let big = Hello::new(3, vec![]).with_body(SettingId::VPN, vec![0; MAX_HELLO_BODY_BYTES + 1]);
    assert!(matches!(
        big.check_bounds(),
        Err(HelloBoundsError::BodyTooLarge { .. })
    ));
    let mut many = Hello::new(3, vec![]);
    for id in 100..120 {
        many = many.with_body(SettingId(id), vec![]);
    }
    assert!(matches!(
        many.check_bounds(),
        Err(HelloBoundsError::TooManyBodies(20))
    ));
    let total = (0..3).fold(Hello::new(3, vec![]), |h, i| {
        h.with_body(SettingId(i), vec![0; MAX_HELLO_BODY_BYTES])
    });
    assert!(matches!(
        total.check_bounds(),
        Err(HelloBoundsError::BodiesTooLarge(_))
    ));
    assert_eq!(Hello::new(3, vec![]).check_bounds(), Ok(()));
}

proptest! {
    #[test]
    fn roles_survive_the_bits(relay in any::<bool>(), server in any::<bool>(), noise in any::<u32>()) {
        let roles = VpnRoles { relay, server };
        prop_assert_eq!(VpnRoles::from_bits(roles.bits()), roles);
        // Unknown bits never turn into roles.
        let masked = noise & !(CapabilityBits::VPN_RELAY.0 | CapabilityBits::VPN_SERVER.0);
        prop_assert_eq!(VpnRoles::from_bits(CapabilityBits(roles.bits().0 | masked)), roles);
    }
}
