use super::*;
use crate::kernel::workspace_vpn::test_offer::{exit_hello, offer};

const EXIT: VpnRoles = VpnRoles {
    relay: false,
    server: true,
};
const RELAY: VpnRoles = VpnRoles {
    relay: true,
    server: false,
};

#[test]
fn a_member_is_a_candidate_only_while_its_hello_says_server_with_an_offer() {
    let mut live = LiveMembers::default();
    let g = live.opened(7, "xavier");
    assert!(
        live.candidates().is_empty(),
        "an open lane alone is nothing"
    );
    assert!(live.heard(7, g, MemberSays::from_hello(&exit_hello(EXIT, "Frankfurt"))));
    let rows = live.candidates();
    assert_eq!(rows.len(), 1);
    assert_eq!(
        (
            rows[0].cid,
            rows[0].label.as_str(),
            rows[0].operator.as_str()
        ),
        (7, "Frankfurt", "xavier")
    );
    assert!(rows[0].online);
    assert!(live.offering(7).is_some());
}

#[test]
fn an_offer_without_the_server_bit_and_a_relay_are_not_candidates() {
    let mut live = LiveMembers::default();
    let g = live.opened(7, "xavier");
    live.heard(
        7,
        g,
        MemberSays::from_hello(&exit_hello(RELAY, "Frankfurt")),
    );
    assert!(live.candidates().is_empty());
    assert!(live.offering(7).is_none());
}

#[test]
fn a_role_turned_off_removes_the_candidate_and_says_so() {
    let mut live = LiveMembers::default();
    let g = live.opened(7, "xavier");
    live.heard(7, g, MemberSays::from_hello(&exit_hello(EXIT, "Frankfurt")));
    assert!(live.heard(7, g, MemberSays::default()), "a change");
    assert!(live.candidates().is_empty());
}

#[test]
fn an_ended_lane_keeps_the_row_offline_and_offers_nothing() {
    let mut live = LiveMembers::default();
    let g = live.opened(7, "xavier");
    live.heard(7, g, MemberSays::from_hello(&exit_hello(EXIT, "Frankfurt")));
    assert!(live.ended(7, g));
    assert!(!live.candidates()[0].online);
    assert!(live.offering(7).is_none());
}

#[test]
fn an_older_link_of_the_same_account_cannot_overwrite_the_newer() {
    let mut live = LiveMembers::default();
    let old = live.opened(7, "xavier");
    let new = live.opened(7, "xavier");
    live.heard(
        7,
        new,
        MemberSays::from_hello(&exit_hello(EXIT, "Frankfurt")),
    );
    assert!(!live.heard(7, old, MemberSays::default()));
    assert!(!live.ended(7, old));
    assert!(live.offering(7).is_some());
}

#[test]
fn an_unreadable_body_is_no_offer() {
    let hello = exit_hello(EXIT, "Frankfurt").with_body(
        citadel_sdk::citadel_negotiation::SettingId::VPN,
        vec![0xff; 9],
    );
    assert_eq!(MemberSays::from_hello(&hello).offer, None);
    assert_eq!(offer("x").label, "x");
}

/// An account signed in on a second device goes on offering from the first.
#[test]
fn a_second_device_that_serves_nobody_takes_no_offer_away() {
    let mut live = LiveMembers::default();
    let computer = live.opened(7, "xavier");
    live.heard(
        7,
        computer,
        MemberSays::from_hello(&exit_hello(EXIT, "Frankfurt")),
    );
    let phone = live.opened(7, "xavier");
    assert!(!live.heard(7, phone, MemberSays::default()));
    assert!(live.offering(7).is_some());
    assert!(!live.ended(7, phone));
    assert!(live.candidates()[0].online);
    assert!(live.ended(7, computer));
    assert!(!live.candidates()[0].online);
}

/// 07 §7.10: whom an account asks to be confirmed to is read from an agent that can ask.
#[test]
fn only_an_agent_that_can_ask_is_read_as_asking() {
    let account = AccountSays {
        round: 1,
        confirm_me_to: [7].into(),
        offered_in: vec![],
    };
    let body = VpnHelloBody {
        account: Some(account.clone()),
        ..VpnHelloBody::default()
    };
    let own = *citadel_proto::constants::PROTOCOL_VERSION;
    let earlier = own - 1;
    assert!(!protocol_version_at_least(
        Some(earlier),
        MEMBER_CONFIRM_SINCE
    ));
    for (version, read) in [(own, Some(account)), (earlier, None)] {
        let hello = Hello::new(version, Vec::new()).with_body(SettingId::VPN, body.encode());
        assert_eq!(MemberSays::from_hello(&hello).account, read, "{version}");
    }
}
