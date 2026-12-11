use super::Roster;
use citadel_user::device_cert::DeviceId;
use std::collections::BTreeSet;

const PHONE: DeviceId = [1; 16];
const LAPTOP: DeviceId = [2; 16];
const TABLET: DeviceId = [3; 16];

fn set(devices: &[DeviceId]) -> BTreeSet<DeviceId> {
    devices.iter().copied().collect()
}

#[test]
fn nothing_known_is_unknown_not_empty() {
    assert_eq!(Roster::default().devices(), None);
}

/// A peer whose agent predates publishing at sign-in: no listing, yet its linked device
/// receives. Control: drop `linked` from `devices` and this account has no device at all.
#[test]
fn an_account_with_no_listing_still_has_its_linked_devices() {
    let mut roster = Roster::default();
    assert!(roster.linked(PHONE), "an unlisted device asks for a fetch");
    assert_eq!(roster.devices(), Some(set(&[PHONE])));
}

#[test]
fn the_listing_and_linked_devices_together() {
    let mut roster = Roster::default();
    roster.linked(TABLET);
    roster.listed(set(&[PHONE, LAPTOP]), set(&[]));
    assert_eq!(roster.devices(), Some(set(&[PHONE, LAPTOP, TABLET])));
    assert!(!roster.linked(PHONE), "a listed device asks for nothing");
}

/// Control: stop filtering `revoked` in `devices` and the revoked laptop stays a target.
#[test]
fn a_revoked_device_is_excluded_even_while_it_is_linked() {
    let mut roster = Roster::default();
    roster.linked(LAPTOP);
    roster.listed(set(&[PHONE]), set(&[LAPTOP]));
    assert_eq!(roster.devices(), Some(set(&[PHONE])));
}

/// Control: drop the `unlisted` difference and the laptop, linked once, stays for ever.
#[test]
fn a_device_the_listing_dropped_leaves_and_offline_ones_stay() {
    let mut roster = Roster::default();
    roster.listed(set(&[PHONE, LAPTOP]), set(&[]));
    roster.linked(LAPTOP);
    roster.listed(set(&[PHONE]), set(&[]));
    assert_eq!(roster.devices(), Some(set(&[PHONE])));
    // A device that was never listed is not removed by a listing that lacks it.
    roster.linked(TABLET);
    roster.listed(set(&[PHONE]), set(&[]));
    assert_eq!(roster.devices(), Some(set(&[PHONE, TABLET])));
}
