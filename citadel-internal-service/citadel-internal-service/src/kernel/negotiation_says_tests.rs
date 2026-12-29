use super::*;
use citadel_sdk::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_sdk::vpn::citadel_vpn::{Audience, IpNet, Records, Serves, VPN_MTU};

const ALICE: u64 = 0xA11CE;
const BOB: u64 = 0xB0B;

fn offer() -> ServerOffer {
    ServerOffer {
        label: "home".into(),
        region: None,
        serves: Serves::Internet,
        v4_pool: Some(IpNet::new("10.77.0.0".parse().unwrap(), 24).unwrap()),
        v6_prefix: None,
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        mtu: VPN_MTU,
        records: Records::Counts,
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Named,
    }
}

fn exit(users: &[u64]) -> Says {
    Says {
        relay: false,
        exit: Some(ExitSays {
            offer: offer(),
            users: users.iter().copied().collect(),
            asks: None,
        }),
    }
}

fn base() -> Hello {
    Hello::new(1, Vec::new())
}

fn said_offer(hello: &Hello) -> Option<ServerOffer> {
    hello
        .body(SettingId::VPN)
        .map(|body| VpnHelloBody::decode(body).unwrap())
        .and_then(|body| body.offer)
}

#[test]
fn the_workspace_server_always_hears_server_with_the_offer() {
    for users in [&[][..], &[ALICE]] {
        let hello = exit(users).onto(base(), Lane::Server);
        assert!(hello.vpn_roles().server, "{users:?}");
        assert_eq!(said_offer(&hello), Some(offer()), "{users:?}");
    }
}

#[test]
fn a_peer_hears_server_only_once_it_may_use_the_exit() {
    let says = exit(&[ALICE]);
    let to_alice = says.onto(base(), Lane::Peer(ALICE));
    assert!(to_alice.vpn_roles().server);
    assert_eq!(said_offer(&to_alice), Some(offer()));
    let to_bob = says.onto(base(), Lane::Peer(BOB));
    assert!(!to_bob.vpn_roles().server, "every other peer hears off");
    assert_eq!(to_bob.body(SettingId::VPN), None, "and no offer");
}

/// 07 §7.10: the offer lists nobody, and does not change as people are added, so an advertised
/// entry's digest holds.
#[test]
fn the_offer_names_nobody_and_stays_the_same_as_people_are_added() {
    let before = exit(&[ALICE]).onto(base(), Lane::Server);
    let after = exit(&[ALICE, BOB]).onto(base(), Lane::Server);
    assert_eq!(before.body(SettingId::VPN), after.body(SettingId::VPN));
    let body = before.body(SettingId::VPN).unwrap();
    for cid in [ALICE, BOB] {
        let bytes = cid.to_le_bytes();
        assert!(
            !body.windows(bytes.len()).any(|w| w == bytes),
            "{cid:#x} is in the body"
        );
    }
}

#[test]
fn the_relay_bit_is_the_same_on_every_lane() {
    let says = Says {
        relay: true,
        ..exit(&[ALICE])
    };
    for lane in [Lane::Server, Lane::Peer(ALICE), Lane::Peer(BOB)] {
        assert!(says.onto(base(), lane).vpn_roles().relay, "{lane:?}");
    }
    let quiet = Says::default();
    assert!(!quiet.onto(base(), Lane::Server).vpn_roles().relay);
}

#[test]
fn an_exit_that_stops_empties_the_offer_it_said() {
    let said = exit(&[ALICE]).onto(base(), Lane::Peer(ALICE));
    let stopped = Says::default().onto(said, Lane::Peer(ALICE));
    assert!(!stopped.vpn_roles().server);
    assert_eq!(said_offer(&stopped), None);
}

/// Accepting someone says `server` again to them alone: the workspace server's Hello, whose offer
/// names nobody, and every other peer's stay as they were.
#[test]
fn accepting_a_peer_is_said_again_to_that_peer_alone() {
    let before = exit(&[ALICE]);
    let to_server = before.onto(base(), Lane::Server);
    let to_alice = before.onto(base(), Lane::Peer(ALICE));
    let to_bob = before.onto(base(), Lane::Peer(BOB));
    let after = exit(&[ALICE, BOB]);
    assert_eq!(after.again(&to_server, Lane::Server), None);
    assert_eq!(after.again(&to_alice, Lane::Peer(ALICE)), None);
    let again = after
        .again(&to_bob, Lane::Peer(BOB))
        .expect("said again to Bob");
    assert!(again.vpn_roles().server);
}

fn said_asks(hello: &Hello) -> Option<Vec<u64>> {
    hello
        .body(SettingId::VPN)
        .map(|body| VpnHelloBody::decode(body).unwrap())
        .and_then(|body| body.asks)
}

/// 07 §7.10: the accounts asked about are named to the workspace server and to nobody else, not
/// even a peer who may use the exit.
#[test]
fn the_accounts_asked_about_are_named_to_the_workspace_server_alone() {
    let mut says = exit(&[ALICE]);
    if let Some(exit) = says.exit.as_mut() {
        exit.asks = Some(vec![ALICE, BOB]);
    }
    let to_server = says.onto(base(), Lane::Server);
    assert_eq!(said_asks(&to_server), Some(vec![ALICE, BOB]));
    for peer in [ALICE, BOB] {
        let to_peer = says.onto(base(), Lane::Peer(peer));
        assert_eq!(
            said_asks(&to_peer),
            None,
            "peer {peer:x} heard who uses the exit"
        );
    }
    assert_eq!(
        said_offer(&says.onto(base(), Lane::Peer(ALICE))),
        Some(offer())
    );
}
