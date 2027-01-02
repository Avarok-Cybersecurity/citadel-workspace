use super::*;
use crate::kernel::vpn::other_end::OWN_SERVER;
use Side::{Outside, Through};

const ME: u64 = 1;
const OTHER_ACCOUNT: u64 = 2;
const APP: u64 = 3;
const VPN_SERVER: u64 = 10;
const FRIEND: u64 = 11;
const VOLUNTEER: u64 = 12;

fn own(cid: u64) -> Option<Use> {
    Some(Use::Server { cid })
}

fn to(session_cid: u64, peer_cid: u64) -> Option<Use> {
    Some(Use::Peer {
        session_cid,
        peer_cid,
    })
}

fn at(address: &str) -> IpAddr {
    address.parse().unwrap()
}

/// An account whose tunnel runs through `VPN_SERVER`, and an app's account.
fn running(include: bool, volunteer: Option<u64>) -> OwnTraffic {
    let mut traffic = OwnTraffic::default();
    assert!(traffic.app(APP));
    traffic.chose(ME, Some(false));
    traffic.toward(ME, VPN_SERVER);
    traffic.runs(ME, VPN_SERVER, volunteer);
    traffic.inside(vec![at("10.77.0.2")]);
    traffic.chose(ME, Some(include));
    traffic
}

fn sides(traffic: &OwnTraffic, all: &[Option<Use>]) -> Vec<Side> {
    all.iter().map(|what| traffic.side(*what)).collect()
}

const EVERY: fn() -> [Option<Use>; 9] = || {
    [
        own(ME),
        to(ME, VPN_SERVER),
        to(ME, VOLUNTEER),
        to(ME, FRIEND),
        own(OTHER_ACCOUNT),
        to(OTHER_ACCOUNT, FRIEND),
        None,
        own(APP),
        to(APP, FRIEND),
    ]
};

#[test]
fn only_an_apps_sessions_go_through_until_the_person_chooses_otherwise() {
    let all_but_the_app = [[Outside; 7].as_slice(), &[Through; 2]].concat();
    let off = running(false, Some(VOLUNTEER));
    assert_eq!(sides(&off, &EVERY()), all_but_the_app);
    assert!(!off.includes_citadel());
}

#[test]
fn with_citadel_included_only_what_carries_the_tunnel_stays_outside() {
    let on = running(true, Some(VOLUNTEER));
    let carry = [[Outside; 3].as_slice(), &[Through; 6]].concat();
    assert_eq!(sides(&on, &EVERY()), carry);
    let direct = running(true, None);
    assert_eq!(
        direct.side(to(ME, VOLUNTEER)),
        Through,
        "who carries nothing"
    );
    let another = to(OTHER_ACCOUNT, VPN_SERVER);
    assert_eq!(on.side(another), Through, "the server, for another account");
}

/// The workspace's own server, as an exit, is reached from inside its tunnel by nobody: the person's
/// other accounts there keep the way they had.
///
/// Control: leave out the server's name and an account of another workspace goes outside too.
#[test]
fn another_account_on_the_server_the_tunnel_ends_at_stays_outside_with_it() {
    let mut on = running(true, None);
    on.on_server(ME, "work.example".into());
    on.on_server(OTHER_ACCOUNT, "work.example".into());
    on.on_server(FRIEND, "other.example".into());
    assert_eq!(
        on.side(own(OTHER_ACCOUNT)),
        Through,
        "a contact is the exit"
    );

    on.toward(ME, OWN_SERVER);
    on.runs(ME, OWN_SERVER, None);
    assert_eq!(on.side(own(OTHER_ACCOUNT)), Outside);
    assert_eq!(on.side(to(OTHER_ACCOUNT, FRIEND)), Through, "its contacts");
    assert_eq!(on.side(own(FRIEND)), Through, "another workspace's server");
    assert_eq!(on.side(own(VOLUNTEER)), Through, "nobody said whose");
    assert_eq!(on.side(own(APP)), Through);

    on.runs(ME, VPN_SERVER, None);
    assert_eq!(on.side(own(OTHER_ACCOUNT)), Through, "the tunnel moved");
}

/// Somebody who offers to carry the way once the tunnel is on is inside it.
#[test]
fn nobody_offers_themselves_a_way_past_the_tunnel() {
    let mut on = running(true, None);
    on.runs(ME, VPN_SERVER, Some(VOLUNTEER));
    assert_eq!(on.side(to(ME, VOLUNTEER)), Through);

    let mut carried = running(true, Some(VOLUNTEER));
    carried.runs(ME, VPN_SERVER, Some(FRIEND));
    assert_eq!(carried.side(to(ME, FRIEND)), Through);
    carried.runs(ME, VPN_SERVER, None);
    assert_eq!(carried.side(to(ME, VOLUNTEER)), Through, "carries no more");
}

#[test]
fn a_tunnel_that_moves_has_both_servers_outside_until_it_has_moved() {
    let mut on = running(true, None);
    on.toward(ME, FRIEND);
    assert_eq!(on.side(to(ME, VPN_SERVER)), Outside);
    assert_eq!(on.side(to(ME, FRIEND)), Outside);
    on.runs(ME, FRIEND, None);
    assert_eq!(on.side(to(ME, VPN_SERVER)), Through);
    assert_eq!(on.side(to(ME, FRIEND)), Outside);
}

#[test]
fn a_contact_waits_for_the_tunnel_and_is_told_only_its_address() {
    let (lan, inside) = (at("192.168.1.9"), at("10.77.0.2"));
    let mut on = running(true, None);
    assert!(!on.waits(to(ME, FRIEND)));
    assert!(on.offers(to(ME, FRIEND), inside) && !on.offers(to(ME, FRIEND), lan));
    assert!(on.offers(to(ME, VPN_SERVER), lan), "its server is outside");

    on.inside(Vec::new());
    assert!(on.waits(to(ME, FRIEND)));
    assert!(!on.offers(to(ME, FRIEND), inside));
    for carries in [own(ME), to(ME, VPN_SERVER)] {
        assert!(!on.waits(carries), "{carries:?}");
    }
    assert!(!on.waits(own(APP)), "no contact learns of it");

    let off = running(false, None);
    assert!(off.offers(to(ME, FRIEND), lan) && !off.waits(to(ME, FRIEND)));
}

#[test]
fn an_account_whose_vpn_is_off_decides_nothing() {
    let mut on = running(true, Some(VOLUNTEER));
    on.chose(ME, None);
    assert!(!on.includes_citadel());
    assert_eq!(on.side(to(ME, FRIEND)), Outside);
    on.chose(ME, Some(true));
    assert_eq!(on.side(to(ME, VOLUNTEER)), Through, "the last tunnel's");
}

/// Whose choice counts: an account's that is signed in, and in a block anybody's it may be for.
#[test]
fn what_an_account_chose_counts_from_its_sign_in_to_its_sign_out() {
    let mut traffic = OwnTraffic::default();
    traffic.saved(ME, true);
    assert!(!traffic.includes_citadel(), "it is not signed in");
    traffic.blocked(true);
    assert_eq!(traffic.side(to(OTHER_ACCOUNT, FRIEND)), Through);
    assert_eq!(traffic.side(own(ME)), Outside, "the way back to its server");
    traffic.blocked(false);
    assert!(!traffic.includes_citadel());

    traffic.signs_in(ME);
    assert!(traffic.includes_citadel());
    traffic.signed_out(ME);
    assert!(!traffic.includes_citadel());
    traffic.signs_in(ME);
    assert!(traffic.includes_citadel(), "it is remembered");
    traffic.chose(ME, None);
    traffic.signs_in(ME);
    assert!(!traffic.includes_citadel(), "it turned its VPN off");
}

/// The names apps' accounts have begin with the person's own identity, but the person may hold an
/// account of such a name. Control: have an app's account win and the tunnel's own link goes
/// through the tunnel.
#[test]
fn an_app_cannot_send_the_link_of_an_account_with_a_vpn_through_the_tunnel() {
    let carrier = [own(ME), to(ME, VPN_SERVER)];
    for include in [false, true] {
        let mut traffic = running(include, None);
        let before = traffic.clone();
        assert!(!traffic.app(ME));
        assert_eq!(traffic, before);

        // The app was first, and the person turns the VPN on with that very account.
        let mut later = OwnTraffic::default();
        assert!(later.app(ME));
        later.chose(ME, Some(include));
        later.toward(ME, VPN_SERVER);
        assert_eq!(sides(&later, &carrier), [Outside; 2]);
    }
    let mut signed_out = running(true, None);
    signed_out.signed_out(ME);
    assert!(!signed_out.app(ME), "it still counts, for the block");
}

/// A volunteer helps chats, files and calls with the VPN on: the link to one is made, on the side
/// the person chose, and waits for nothing once the tunnel is up.
/// Control: have `waits` say yes for every contact and both fail.
#[test]
fn a_volunteer_who_carries_no_vpn_is_still_reached_with_it_on() {
    for (include, side) in [(false, Outside), (true, Through)] {
        let traffic = running(include, None);
        let link = to(ME, VOLUNTEER);
        assert_eq!(traffic.side(link), side);
        assert!(!traffic.waits(link), "included: {include}");
    }
}
