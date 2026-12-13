use super::*;
use crate::kernel::pairing::approve::seal;
use crate::kernel::pairing::approve::tests::{answered, root, sealing};
use crate::kernel::pairing::codec::HandoverBlob;

/// A handover makes the new device the root: the handed root becomes its account key.
#[test]
fn a_handover_grant_makes_the_new_device_the_primary() {
    let (join, approval, standing) = answered(None, 5);
    let handover = HandoverBlob {
        root: root(),
        devices: vec![],
    };
    let (_, grant, device_id) = seal(Some(&standing), approval, sealing(Some(handover))).unwrap();
    let opened = open(join, &grant, "phone".into(), None).unwrap();
    assert!(opened.primary());
    let Standing::Identity(identity) = &opened.standing else {
        panic!("primary")
    };
    assert_eq!(identity.device_id, device_id);
    assert_eq!(
        opened.root.as_ref().map(|root| root.public_key()),
        Some(root().public_key())
    );
}

/// Control: drop the root check in `open` → a forged root is taken and this fails.
#[test]
fn a_handed_root_that_is_not_the_approving_identity_is_refused() {
    let (join, approval, standing) = answered(None, 5);
    let forged = HandoverBlob {
        root: AccountSigningKey::from_seed([9; 32]),
        devices: vec![],
    };
    let (_, grant, _) = seal(Some(&standing), approval, sealing(Some(forged))).unwrap();
    assert!(open(join, &grant, "phone".into(), None).is_err());
}

#[test]
fn garbage_is_not_a_grant() {
    let (join, _, _) = answered(None, 5);
    assert!(open(join, b"\x01garbage", "phone".into(), None).is_err());
}
