//! The IPv6 legs of a move (plan 18.4): the move onto IPv6 and back, a relay left for either,
//! and the hold an end names so the other's ask cannot move it onto IPv6.

use super::tests::{both_agreed, terms};
use super::{agree, Agreed, Leg, Relays};
use crate::proto::link::p2p::direct::Families;
use crate::proto::peer::p2p_move_ipv6::MoveAsk;
use citadel_link::PathStage;
use citadel_types::proto::Family;

fn direct(families: Families) -> Option<Agreed> {
    Some(Agreed {
        stage: PathStage::Direct,
        families,
        relays: Relays::Any,
    })
}

/// A direct route asked onto one family is punched again over that family alone, whichever end
/// asked: onto IPv6 from a direct route or a relay, onto IPv4 from a direct route. Control: drop the `DirectIpv6` arm of `agree` and the
/// first assertion fails.
#[test]
fn a_route_asked_onto_one_family_is_punched_over_it_alone() {
    use Leg::*;
    for on in [Direct, Turn] {
        assert_eq!(
            both_agreed(terms(Some(DirectIpv6), on), terms(None, on)),
            direct(Families::Ipv6Only)
        );
    }
    assert_eq!(
        both_agreed(terms(None, Direct), terms(Some(DirectIpv4), Direct)),
        direct(Families::Ipv4Only)
    );
    // A relay is never left for IPv4 by an ask of its own.
    assert_eq!(
        both_agreed(terms(None, Turn), terms(Some(DirectIpv4), Turn)),
        None
    );
    assert_eq!(
        both_agreed(terms(Some(Direct), Turn), terms(None, Turn)),
        direct(Families::Both)
    );
    assert_eq!(
        both_agreed(terms(Some(DirectIpv6), PeerRelay), terms(None, PeerRelay)),
        None
    );
}

/// Control: let `agree` take `DirectIpv6` whatever is held and the first assertion fails.
#[test]
fn an_end_that_holds_ipv6_is_never_moved_onto_it() {
    use Leg::*;
    assert_eq!(
        both_agreed(
            terms(Some(DirectIpv6), Direct),
            terms(Some(HoldsIpv6), Direct)
        ),
        None
    );
    assert_eq!(
        both_agreed(
            terms(Some(DirectIpv6), Direct),
            terms(Some(DirectIpv4), Direct)
        ),
        direct(Families::Ipv4Only),
        "the move back gave way to the move onto IPv6"
    );
    assert_eq!(
        both_agreed(terms(Some(DirectIpv6), Turn), terms(Some(HoldsIpv6), Turn)),
        None
    );
    assert_eq!(
        both_agreed(terms(Some(Turn), Direct), terms(Some(HoldsIpv6), Direct)),
        Some(Agreed {
            stage: PathStage::Turn,
            families: Families::Both,
            relays: Relays::Any,
        })
    );
}

/// An end asking something else, say a relay after a breach, is not moved onto IPv6 by the
/// leader's ask. Control: let the leader's ask win in `agree` and the move goes onto IPv6.
#[test]
fn a_move_onto_ipv6_gives_way_to_any_other_ask() {
    use Leg::*;
    assert_eq!(
        both_agreed(terms(Some(DirectIpv6), Direct), terms(Some(Turn), Direct)),
        Some(Agreed {
            stage: PathStage::Turn,
            families: Families::Both,
            relays: Relays::Any,
        })
    );
}

/// Control: drop `narrowed(held)` from the `(Turn, Direct)` arm and the first assertion fails.
#[test]
fn a_relay_left_while_an_end_holds_ipv6_punches_ipv4_alone() {
    use Leg::*;
    assert_eq!(
        both_agreed(terms(Some(Direct), Turn), terms(Some(HoldsIpv6), Turn)),
        direct(Families::Ipv4Only)
    );
    assert_eq!(
        agree(terms(Some(HoldsIpv6), Turn), terms(None, Turn), true, true),
        None
    );
}

#[test]
fn an_end_names_its_ask_or_its_hold() {
    use crate::proto::peer::p2p_path::P2pPath;
    let v6 = MoveAsk::DirectOver(Family::V6);
    assert_eq!(Leg::asked(v6), Leg::DirectIpv6);
    assert_eq!(Leg::asked(MoveAsk::DirectOver(Family::V4)), Leg::DirectIpv4);
    assert_eq!(Leg::asked(MoveAsk::To(P2pPath::Turn)), Leg::Turn);
    assert_eq!(Leg::named(None, true), Some(Leg::HoldsIpv6));
    assert_eq!(Leg::named(None, false), None);
    assert_eq!(Leg::named(Some(v6), true), Some(Leg::DirectIpv6));
}

/// The legs an end from before reads.
#[derive(serde::Serialize, serde::Deserialize, Debug)]
enum LegBefore {
    Direct,
    Turn,
    ServerRelay,
    PeerRelay,
    Spare,
}

/// The new legs travel after every older one (a spare included), so an end from before reads every leg it knows
/// as before; the new ones it cannot read are never sent to one.
#[test]
fn the_ipv6_legs_leave_the_older_legs_wire_form_alone() {
    use citadel_user::serialization::SyncIO;
    let old = [
        Leg::Direct,
        Leg::Turn,
        Leg::ServerRelay,
        Leg::PeerRelay,
        Leg::Spare,
    ];
    for leg in old {
        let read = LegBefore::deserialize_from_vector(&leg.serialize_to_vector().unwrap());
        assert_eq!(format!("{:?}", read.unwrap()), format!("{leg:?}"));
    }
    for new in [Leg::DirectIpv6, Leg::DirectIpv4, Leg::HoldsIpv6] {
        let new = new.serialize_to_vector().unwrap();
        assert!(LegBefore::deserialize_from_vector(&new).is_err());
    }
}

/// A pair whose IPv4 NATs cannot be punched punches IPv6 alone, and nothing while IPv6 is held:
/// its direct stage ends at once. Otherwise a hold narrows a punch of both to IPv4. Control: drop
/// the `if held => None` arm of `of_pair` and the second assertion fails.
#[test]
fn a_direct_punch_follows_the_pair_s_verdict_and_hold() {
    use crate::proto::peer::p2p_move_ipv6::Ipv6Moves;
    let closed = Ipv6Moves::default();
    closed.set_plan(true, false, true);
    assert_eq!(Families::Both.of_pair(&closed), Some(Families::Ipv6Only));
    closed.publish_hold(true);
    assert_eq!(
        Families::Both.of_pair(&closed),
        None,
        "punched the held family"
    );
    let open = Ipv6Moves::default();
    open.set_plan(true, true, true);
    assert_eq!(Families::Both.of_pair(&open), Some(Families::Both));
    open.publish_hold(true);
    assert_eq!(Families::Both.of_pair(&open), Some(Families::Ipv4Only));
    assert_eq!(Families::Ipv6Only.of_pair(&open), Some(Families::Ipv6Only));
}

/// A TURN route asked onto our relays is opened again on TURN with our relays alone, whichever
/// end asked; from any other path the ask moves nothing. Control: give the `(Turn, TurnOurs)` arm
/// `Relays::Any` and the first assertion fails.
#[test]
fn a_route_asked_onto_our_relays_is_made_again_on_them_alone() {
    use Leg::*;
    assert_eq!(
        both_agreed(terms(Some(TurnOurs), Turn), terms(None, Turn)),
        Some(Agreed {
            stage: PathStage::Turn,
            families: Families::Both,
            relays: Relays::Ours,
        })
    );
    assert_eq!(
        both_agreed(terms(Some(TurnOurs), Direct), terms(None, Direct)),
        None
    );
}

/// A volunteer's route that may not carry VPN is moved onto another volunteer's held route or
/// onto TURN on our relays alone, whichever end asked. Control: drop `Leg::PeerRelay` from either
/// arm's source and its assertion fails.
#[test]
fn a_volunteer_route_moves_onto_another_volunteer_s_or_our_relays() {
    use Leg::*;
    let stage = |stage, relays| {
        Some(Agreed {
            stage,
            families: Families::Both,
            relays,
        })
    };
    let onto = |to| both_agreed(terms(Some(to), PeerRelay), terms(None, PeerRelay));
    assert_eq!(onto(PeerRelay), stage(PathStage::PeerRelay, Relays::Any));
    assert_eq!(onto(TurnOurs), stage(PathStage::Turn, Relays::Ours));
}

/// Control: keep every server in `Relays::apply` and Cloudflare's stays.
#[test]
fn our_relays_alone_leave_out_every_server_not_ranked_ours() {
    use citadel_wire::udp_traversal::turn_relay::{
        TurnPolicy, TurnRelayConfig, TurnServerCredential,
    };
    let server = |host: &str, priority: Option<u8>| {
        let server =
            TurnServerCredential::new(&format!("turn:{host}:3478"), "u", "p", None).unwrap();
        match priority {
            Some(p) => server.with_priority(p),
            None => server,
        }
    };
    let servers = vec![
        server("ours", Some(0)),
        server("cloudflare", Some(10)),
        server("unranked", None),
    ];
    let config = TurnRelayConfig::new(servers, TurnPolicy::Fallback);
    let hosts = |config: &TurnRelayConfig| -> Vec<String> {
        config.servers.iter().map(|s| s.url.host.clone()).collect()
    };
    assert_eq!(hosts(&Relays::Ours.apply(config.clone())), ["ours"]);
    assert_eq!(hosts(&Relays::Any.apply(config)).len(), 3);
}
