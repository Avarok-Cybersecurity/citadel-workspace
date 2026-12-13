//! A sign-in window through both sides, in memory: no certificate, nothing recorded among the
//! root's devices, and no step of a device's pairing accepts it.

use super::tests::{account, root, sealing, NOW};
use super::*;
use crate::kernel::pairing::codec::HandoverBlob;
use crate::kernel::pairing::join;
use citadel_sdk::prelude::device_pairing::ConfirmedJoin;

const APP: &str = "notes.example";

fn window_answered(standing: Option<&Standing>) -> (ConfirmedJoin, ConfirmedApproval, Standing) {
    let (joining, offer) = join::begin_sign_in_window(APP.into(), NOW).unwrap();
    let code = joining.code();
    assert!(code.sign_in_window);
    let (next, pairing) = begin_sign_in_window(standing, &root(), &code, offer, NOW).unwrap();
    assert_eq!(pairing.sign_in_window(), Some(APP));
    let heard = joining.receive_hello(pairing.hello()).unwrap();
    assert_eq!(heard.short_code(), pairing.short_code());
    (heard.confirm(), pairing.confirm(), next)
}

/// Control: seal a window as a device in `approve::seal` (skip its `sign_in_window()` branch) →
/// the SDK refuses to certify it.
#[test]
fn a_window_is_let_in_with_no_certificate_and_the_root_records_nothing() {
    let (join, approval, standing) = window_answered(None);
    let (standing, grant, device_id) = seal(Some(&standing), approval, sealing(None)).unwrap();
    let Standing::Identity(identity) = &standing else {
        panic!("the approver stays the root")
    };
    assert!(
        identity.devices.is_empty(),
        "a window is no device of the root's"
    );
    let opened = join::open(join, &grant, "ignored".into(), Some(APP.into())).unwrap();
    assert_eq!(opened.device_id, device_id);
    assert!(!opened.primary());
    let Standing::SignInWindow(window) = opened.standing else {
        panic!("the window keeps a sign-in window's standing")
    };
    assert_eq!((window.device_id, window.app.as_str()), (device_id, APP));
}

/// Control: let `SignInWindow` through `root_of` → a window answers a window.
#[test]
fn only_the_root_answers_a_window() {
    let (join, approval, standing) = window_answered(None);
    let (_, grant, _) = seal(Some(&standing), approval, sealing(None)).unwrap();
    let window = join::open(join, &grant, "x".into(), Some(APP.into()))
        .unwrap()
        .standing;
    let (joining, offer) = join::begin_sign_in_window(APP.into(), NOW).unwrap();
    let refused = begin_sign_in_window(Some(&window), &root(), &joining.code(), offer, NOW);
    assert_eq!(refused.err().as_deref(), Some(ONLY_THE_PRIMARY));
}

/// Controls: open every grant as a window's in `join::open` → the device path no longer refuses a
/// window's grant; drop the handover check in `open_window` → a window is handed the identity.
#[test]
fn a_window_grant_never_opens_as_a_device_nor_carries_the_identity() {
    let (join, approval, standing) = window_answered(None);
    let (_, grant, _) = seal(Some(&standing), approval, sealing(None)).unwrap();
    assert!(join::open(join, &grant, "x".into(), None).is_err());

    let (join, approval, standing) = window_answered(None);
    let handing = HandoverBlob {
        root: root(),
        devices: Vec::new(),
    };
    let mut with_root = sealing(None);
    with_root.account = account(Some(handing));
    let (_, grant, _) = seal(Some(&standing), approval, with_root).unwrap();
    let refused = join::open(join, &grant, "x".into(), Some(APP.into()));
    assert!(refused.err().unwrap().contains("never handed the identity"));
}
