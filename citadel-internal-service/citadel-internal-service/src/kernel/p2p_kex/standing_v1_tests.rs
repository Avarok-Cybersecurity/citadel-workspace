use super::*;
use crate::kernel::p2p_kex::standing_book::BOOK_FORMAT_V1;
use citadel_sdk::prelude::AccountSigningKey;

fn certificate_v1(id: u8) -> CertificateV1 {
    CertificateV1 {
        device_id: [id; 16],
        device_key: AccountSigningKey::from_seed([2; 32]).public_key(),
        issued_at_s: 7,
        epoch: 0,
        signature: vec![9; 3309],
    }
}

/// A book written by the agent before wake keys still loads: each standing as it was, every
/// certificate naming no wake key, and the root holding no certificate of its own.
/// Control: drop the `[BOOK_FORMAT_V1, ..]` arm in `StandingBook::decode` → "not a format".
#[test]
fn a_format_one_book_loads_with_no_wake_keys() {
    let mut accounts = BTreeMap::new();
    let _ = accounts.insert(
        1,
        StandingV1::Identity(IdentityStandingV1 {
            device_id: [0xAA; 16],
            revocations: None,
            devices: vec![ApprovedDeviceV1 {
                certificate: certificate_v1(3),
                label: "tablet".into(),
            }],
            used_offers: UsedOffers::none(),
        }),
    );
    let _ = accounts.insert(
        2,
        StandingV1::Certified(CertifiedStandingV1 {
            label: "phone".into(),
            identity_key: vec![4; 1952],
            certificate: certificate_v1(5),
            revocations: None,
        }),
    );
    let mut sign_ins = BTreeMap::new();
    let _ = sign_ins.insert(2, DeviceSignInSecret(vec![8; 80]));
    let body = bincode2::serialize(&StandingBookV1 { accounts, sign_ins }).unwrap();
    let book = StandingBook::decode(&[&[BOOK_FORMAT_V1][..], &body].concat()).unwrap();

    let Some(Standing::Identity(identity)) = book.get(1) else {
        panic!("account 1 is still the root");
    };
    assert_eq!(identity.device_id, [0xAA; 16]);
    assert_eq!(identity.own_certificate, None);
    assert_eq!(identity.devices[0].label, "tablet");
    assert_eq!(identity.devices[0].certificate.device_id, [3; 16]);
    assert_eq!(identity.devices[0].certificate.wake_key_digest, None);
    let Some(Standing::Certified(device)) = book.get(2) else {
        panic!("account 2 is still a certified device");
    };
    assert_eq!(device.certificate.signature, vec![9; 3309]);
    assert_eq!(device.certificate.wake_key_digest, None);
    assert!(book.sign_in(2).is_some());
}
