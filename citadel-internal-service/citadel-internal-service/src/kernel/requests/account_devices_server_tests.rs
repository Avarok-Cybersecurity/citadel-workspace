use super::*;
use crate::kernel::p2p_kex::standing::{IdentityStanding, SignInWindowStanding};
use citadel_internal_service_types::{AccountDevice, DeviceRole};
use citadel_sdk::prelude::device_cert::FIRST_DEVICE;

fn device(id: u8, revoked: bool) -> AccountDevice {
    AccountDevice {
        device_id_hex: hex::encode([id; 16]),
        label: format!("device {id}"),
        fingerprint: String::new(),
        certified_at_s: 0,
        revoked,
    }
}

/// Control: allow `None` (the first device) in `may_withdraw` → the primary is let through.
#[test]
fn only_a_sign_in_window_may_withdraw() {
    let window = Standing::SignInWindow(SignInWindowStanding {
        device_id: [7; 16],
        app: "notes.example".into(),
    });
    assert!(may_withdraw(Some(&window)).is_ok());
    let primary = Standing::Identity(IdentityStanding::first_device(FIRST_DEVICE));
    for refused in [None, Some(&primary)] {
        assert_eq!(may_withdraw(refused).unwrap_err(), ONLY_A_WINDOW_WITHDRAWS);
    }
}

/// Controls: keep every device in `retain_held` → the withdrawn one is listed; drop the
/// `revoked` clause → a revoked device vanishes from the root's list.
#[test]
fn the_list_hides_a_device_the_server_no_longer_holds_and_keeps_revoked_ones() {
    let mut info = AccountDevicesInfo {
        cid: 1,
        role: DeviceRole::Primary,
        devices: vec![device(2, false), device(3, false), device(4, true)],
        request_id: None,
    };
    let held: HashSet<String> = [hex::encode([2u8; 16])].into_iter().collect();
    retain_held(&mut info, &held);
    let ids: Vec<_> = info
        .devices
        .iter()
        .map(|d| d.device_id_hex.clone())
        .collect();
    assert_eq!(ids, vec![hex::encode([2u8; 16]), hex::encode([4u8; 16])]);
}
