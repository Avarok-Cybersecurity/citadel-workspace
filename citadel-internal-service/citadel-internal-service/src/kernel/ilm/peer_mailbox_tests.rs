use super::*;

const ME: u64 = 1;
const PEER: u64 = 2;

fn device(cid: u64, n: u8) -> PeerAddress {
    PeerAddress::new(cid, [n; 16])
}

/// Control: answering `Hold` for (false, false, true) restores the old wait for a link, and this
/// fails, as the rig's `a_message_to_a_signed_out_peer_is_held_by_the_server` does.
#[test]
fn a_listed_peer_device_no_link_reaches_is_reached_through_its_mailbox() {
    assert_eq!(route(device(PEER, 1), ME, false, true), Route::PeerMailbox);
}

#[test]
fn a_live_link_is_used_whenever_one_reaches_the_device() {
    assert_eq!(route(device(PEER, 1), ME, true, true), Route::Link);
    assert_eq!(route(device(PEER, 1), ME, true, false), Route::Link);
}

#[test]
fn a_device_nothing_reaches_holds_its_frames() {
    assert_eq!(route(device(PEER, 1), ME, false, false), Route::Hold);
    assert_eq!(route(device(ME, 2), ME, false, false), Route::Hold);
}

#[test]
fn the_accounts_own_listed_devices_are_reached_through_its_mailbox() {
    assert_eq!(route(device(ME, 2), ME, false, true), Route::OwnMailbox);
}

#[test]
fn a_frame_is_deposited_once_per_device_until_a_deposit_fails() {
    let mut deposited = Deposited::default();
    assert!(deposited.first(device(PEER, 1), b"frame"));
    assert!(
        !deposited.first(device(PEER, 1), b"frame"),
        "deposited again"
    );
    assert!(
        deposited.first(device(PEER, 2), b"frame"),
        "another device's copy"
    );
    assert!(deposited.first(device(PEER, 1), b"other"), "another frame");
    deposited.failed(device(PEER, 1), b"frame");
    assert!(
        deposited.first(device(PEER, 1), b"frame"),
        "a failed deposit is due again"
    );
}

#[test]
fn only_the_newest_deposits_are_remembered() {
    let mut deposited = Deposited::default();
    for n in 0..=REMEMBERED as u32 {
        assert!(deposited.first(device(PEER, 1), &n.to_be_bytes()));
    }
    assert_eq!(deposited.order.len(), REMEMBERED);
    assert!(
        deposited.first(device(PEER, 1), &0u32.to_be_bytes()),
        "the oldest is forgotten"
    );
}

#[test]
fn a_member_is_held_by_its_mailbox_only_with_no_link_and_a_listed_device() {
    let (bob, carol) = (device(PEER, 1), device(PEER + 1, 1));
    assert!(held_by_mailbox(PEER, &[], &[bob]));
    assert!(
        !held_by_mailbox(PEER, &[bob], &[bob]),
        "a live link: the wake is for it"
    );
    assert!(
        !held_by_mailbox(PEER, &[], &[carol]),
        "nothing listed: nothing deposited"
    );
}
