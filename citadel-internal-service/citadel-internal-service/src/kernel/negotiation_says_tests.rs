use super::*;
use citadel_sdk::prelude::volunteer_relay::{Bound, ResourceLimit};
use citadel_sdk::vpn::citadel_vpn::{Audience, IpNet, RecordsOffer, Serves, VPN_MTU};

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
        records: RecordsOffer {
            on: false,
            days: 30,
        },
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Named,
    }
}

fn exit(users: &[u64]) -> Says {
    Says {
        exit: Some(ExitSays {
            offer: offer(),
            users: users.iter().copied().collect(),
            rooms: vec!["finance".into()],
        }),
        server_confirms: true,
        server_known: true,
        ..Says::default()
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

fn said_account(hello: &Hello) -> Option<AccountSays> {
    hello
        .body(SettingId::VPN)
        .map(|body| VpnHelloBody::decode(body).unwrap())
        .and_then(|body| body.account)
}

/// 07 §7.10: whom the account asks to be confirmed to, and the rooms its exit is offered to, are
/// said to the workspace server and to nobody else, not even a peer who may use the exit.
#[test]
fn what_is_asked_of_the_workspace_server_is_said_to_it_alone() {
    let says = Says {
        confirm_me_to: [BOB].into(),
        round: 4,
        ..exit(&[ALICE])
    };
    let asked = AccountSays {
        round: 4,
        confirm_me_to: [BOB].into(),
        offered_in: vec!["finance".into()],
    };
    assert_eq!(said_account(&says.onto(base(), Lane::Server)), Some(asked));
    for peer in [ALICE, BOB] {
        let to_peer = says.onto(base(), Lane::Peer(peer));
        assert_eq!(said_account(&to_peer), None, "{peer:x} heard it");
    }
}

/// A workspace server from before it can confirm anybody is asked nothing.
#[test]
fn an_older_workspace_server_is_asked_nothing() {
    let says = Says {
        confirm_me_to: [BOB].into(),
        server_confirms: false,
        server_known: true,
        ..exit(&[ALICE])
    };
    let to_server = says.onto(base(), Lane::Server);
    assert_eq!(said_account(&to_server), None);
    assert_eq!(said_offer(&to_server), Some(offer()));
}

/// Wanting no computer any more is said again, as no ask at all.
#[test]
fn an_account_that_asks_no_more_says_so() {
    let asks = Says {
        confirm_me_to: [BOB].into(),
        server_confirms: true,
        server_known: true,
        ..Says::default()
    };
    let said = asks.onto(base(), Lane::Server);
    assert!(said_account(&said).is_some());
    let quiet = Says {
        server_confirms: true,
        server_known: true,
        ..Says::default()
    };
    let again = quiet.again(&said, Lane::Server).expect("said again");
    assert_eq!(said_account(&again), None);
}

/// Signing out takes back both what was asked and what was offered, in a round of its own.
#[test]
fn a_goodbye_takes_back_all_the_workspace_server_was_told() {
    let says = Says {
        confirm_me_to: [BOB].into(),
        round: 3,
        ..exit(&[ALICE])
    };
    assert_eq!(says.goodbye(&base()), None, "it was told nothing");
    let said = says.onto(base(), Lane::Server);
    let (hello, round) = says.goodbye(&said).expect("it was told");
    let account = said_account(&hello).expect("the round is said");
    assert_eq!((account.round, round), (4, 4));
    assert!(account.confirm_me_to.is_empty() && account.offered_in.is_empty());
    assert_eq!(said_offer(&hello), None);
    assert!(!hello.vpn_roles().server);
}

#[test]
fn a_server_not_known_to_be_the_workspaces_hears_of_no_computer() {
    let says = |server_known| Says {
        confirm_me_to: [7].into(),
        server_confirms: true,
        server_known,
        ..Says::default()
    };
    assert_eq!(says(false).account(), None);
    let known = says(true).account().expect("asks");
    assert_eq!(known.confirm_me_to, [7].into());
}
