use super::*;
use crate::kernel::workspace_vpn::live::MemberSays;
use crate::kernel::workspace_vpn::test_offer::exit_hello;
use citadel_identity::{server_id, verify_vpn_list};
use citadel_sdk::citadel_negotiation::VpnRoles;
use citadel_sdk::vpn::citadel_vpn::{accept_list, ListRefusal, Word};

const EXIT: VpnRoles = VpnRoles {
    relay: false,
    server: true,
};
const NOW: u64 = 1_800_000_000_000;

fn key() -> ServerKey {
    ServerKey::from_seed(&[9; citadel_identity::SEED_LEN])
}

/// Members 7 and 8 serve; 9 is connected and says nothing.
fn live() -> LiveMembers {
    let mut live = LiveMembers::default();
    for (cid, label) in [(7, "Frankfurt"), (8, "Oslo")] {
        let g = live.opened(cid, "op");
        live.heard(cid, g, MemberSays::from_hello(&exit_hello(EXIT, label)));
    }
    live.opened(9, "quiet");
    live
}

fn policy(advertised: Vec<u64>) -> VpnAdvertisePolicy {
    VpnAdvertisePolicy {
        advertised,
        allow_citadel_relays: false,
    }
}

fn prints(cids: &[u64]) -> HashMap<u64, [u8; 32]> {
    cids.iter().map(|c| (*c, [*c as u8; 32])).collect()
}

#[test]
fn the_list_is_the_admins_choice_in_order_narrowed_to_live_servers() {
    let live = live();
    let chosen = listable(&policy(vec![8, 9, 7, 42]), &live);
    assert_eq!(chosen, vec![8, 7], "9 says nothing, 42 was never heard");
    let list = build_list(&chosen, &live, &prints(&[7, 8]), [1; 32], 5, NOW);
    let cids: Vec<u64> = list.entries.iter().map(|e| e.cid).collect();
    assert_eq!(cids, vec![8, 7]);
    assert_eq!(list.entries[0].label, "Oslo");
    assert_eq!(list.entries[0].identity_fingerprint, [8; 32]);
    assert_eq!(
        list.entries[0].offer_digest,
        live.offering(8).unwrap().1.digest()
    );
    assert_eq!(
        list.expires_ms - list.issued_ms,
        LIST_LIFETIME.as_millis() as u64
    );
}

#[test]
fn a_node_without_a_published_identity_is_left_out() {
    let live = live();
    let list = build_list(&[7, 8], &live, &prints(&[7]), [1; 32], 5, NOW);
    assert_eq!(list.entries.len(), 1);
    assert_eq!(list.entries[0].cid, 7);
}

#[test]
fn a_member_accepts_the_signed_list_under_the_servers_key_and_only_that() {
    let key = key();
    let workspace = server_id(key.public_key());
    let list = build_list(&[7], &live(), &prints(&[7]), workspace, 5, NOW);
    let signed = sign(&list, &key);
    let check = |bytes: &[u8], sig: &[u8]| verify_vpn_list(key.public_key(), bytes, sig).is_ok();
    assert_eq!(
        accept_list(&signed, workspace, Some(4), NOW, check),
        Ok(list)
    );

    let other = ServerKey::from_seed(&[3; citadel_identity::SEED_LEN]);
    let forged = sign(
        &build_list(&[7, 8], &live(), &prints(&[7, 8]), workspace, 6, NOW),
        &other,
    );
    let check = |bytes: &[u8], sig: &[u8]| verify_vpn_list(key.public_key(), bytes, sig).is_ok();
    assert_eq!(
        accept_list(&forged, workspace, None, NOW, check),
        Err(ListRefusal::BadSignature)
    );
}

#[test]
fn serials_rise_by_one_from_the_stored_last_whatever_the_clock_says() {
    assert_eq!(next_serial(None, NOW), NOW);
    assert_eq!(next_serial(Some(NOW), NOW), NOW + 1);
    assert_eq!(next_serial(Some(NOW + 50), NOW), NOW + 51);
    assert_eq!(
        next_serial(Some(5), NOW),
        6,
        "a clock now ahead does not jump the serial"
    );
    assert!(REISSUE_EVERY < LIST_LIFETIME);
}

/// A list idle past the refresh point is sent again on the next thing that happens.
#[test]
fn a_list_is_due_again_after_the_refresh_interval_and_not_before() {
    let every = REISSUE_EVERY.as_millis() as u64;
    assert!(
        !reissue_due(None, NOW),
        "nothing issued: the first issue is not a refresh"
    );
    assert!(!reissue_due(Some(NOW), NOW + every - 1));
    assert!(reissue_due(Some(NOW), NOW + every));
    assert!(
        reissue_due(Some(NOW), NOW + 25 * 3_600_000),
        "a link idle 25 hours"
    );
}

fn sent<'a>(signed: &'a SignedAdvertisedList, key: &'a ServerKey) -> SentList<'a> {
    SentList {
        signed,
        key: key.public_key(),
    }
}

/// A body over the limit would be dropped whole by the member, the server's own offer with it.
#[test]
fn a_list_too_long_for_a_hello_is_left_out_and_the_rest_is_sent() {
    let own = crate::kernel::workspace_vpn::test_offer::offer("This workspace");
    let key = key();
    let long = SignedAdvertisedList {
        list_bytes: vec![0; MAX_HELLO_BODY_BYTES],
        signature: vec![0; 8],
    };
    let hello = member_hello(1, Some(sent(&long, &key)), Some(&own), true, None, None);
    let encoded = hello.body(SettingId::VPN).unwrap();
    assert!(encoded.len() <= MAX_HELLO_BODY_BYTES, "{}", encoded.len());
    let body = VpnHelloBody::decode(encoded).unwrap();
    assert_eq!(body.offer, Some(own));
    assert_eq!((body.advertised, body.server_key), (None, None));
}

/// Guests and any member without `UseVpn` are never sent VPN servers (decision 12).
#[test]
fn only_a_member_holding_use_vpn_is_sent_the_list() {
    let key = key();
    let signed = sign(
        &build_list(&[7], &live(), &prints(&[7]), [1; 32], 5, NOW),
        &key,
    );
    let to_member = member_hello(1, Some(sent(&signed, &key)), None, true, None, None);
    let body = VpnHelloBody::decode(to_member.body(SettingId::VPN).unwrap()).unwrap();
    assert_eq!(body.advertised, Some(signed.clone()));
    assert_eq!(body.offer, None);
    assert_eq!(
        body.server_key.as_deref(),
        Some(key.public_key().as_bytes().as_slice()),
        "a member that pinned no key is sent the one that signed"
    );
    let to_guest = member_hello(1, Some(sent(&signed, &key)), None, false, None, None);
    assert_eq!(to_guest.body(SettingId::VPN), None);
    assert_eq!(to_guest.bodies, None);
    assert!(to_member.vpn_roles().is_off() && to_guest.vpn_roles().is_off());
}

/// A self-hosted exit says `server` with its own offer, in the same body as the list, and only
/// to a member holding `UseVpn` (07 §7.8, 03 §3.4).
#[test]
fn an_exit_server_offers_itself_beside_the_list_only_to_use_vpn_holders() {
    let own = crate::kernel::workspace_vpn::test_offer::offer("This workspace");
    let key = key();
    let signed = sign(
        &build_list(&[7], &live(), &prints(&[7]), [1; 32], 5, NOW),
        &key,
    );
    let to_member = member_hello(1, Some(sent(&signed, &key)), Some(&own), true, None, None);
    let body = VpnHelloBody::decode(to_member.body(SettingId::VPN).unwrap()).unwrap();
    assert_eq!(body.offer, Some(own.clone()));
    assert_eq!(body.advertised, Some(signed.clone()));
    assert_eq!(to_member.vpn_roles(), EXIT);

    let unlisted = member_hello(1, None, Some(&own), true, None, None);
    let body = VpnHelloBody::decode(unlisted.body(SettingId::VPN).unwrap()).unwrap();
    assert_eq!((body.offer, body.advertised), (Some(own.clone()), None));
    assert_eq!(body.server_key, None, "the key goes only beside a list");

    let to_guest = member_hello(1, Some(sent(&signed, &key)), Some(&own), false, None, None);
    assert_eq!(to_guest.bodies, None);
    assert!(
        to_guest.vpn_roles().is_off(),
        "a guest is not told the server serves"
    );
}

/// 07 §7.10: an account that spoke is answered, even one that does not hold `UseVpn` itself, and
/// nothing else rides with the answer.
#[test]
fn an_account_that_spoke_is_answered_and_nothing_more() {
    let says = ServerSays {
        entitled: Default::default(),
        heard: 4,
        confirmed: [(9, Word::No)].into(),
    };
    let to_node = member_hello(1, None, None, false, Some(says.clone()), None);
    let body = VpnHelloBody::decode(to_node.body(SettingId::VPN).unwrap()).unwrap();
    let only = VpnHelloBody {
        server: Some(says),
        ..VpnHelloBody::default()
    };
    assert_eq!(body, only);
    assert!(to_node.vpn_roles().is_off());
}
