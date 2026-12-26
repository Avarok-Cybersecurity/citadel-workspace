use std::time::Duration;

use super::*;
use crate::proto::{PathClass, PathClasses};

const S: fn(u64) -> Duration = Duration::from_secs;
const A: u64 = 1;
const B: u64 = 2;
const N: RelayNonce = [9; 32];

fn policy() -> PeerRelayUse {
    PeerRelayUse::Volunteers(RelayScope::SameWorkspace)
}

fn ctx(policy: &PeerRelayUse) -> OfferContext<'_> {
    OfferContext {
        policy,
        relay_only: false,
        forwarder_in_scope: true,
        live_with_requester: true,
        all_at_version: true,
    }
}

fn offer() -> IncomingOffer {
    IncomingOffer {
        forwarder: B,
        offer_id: 11,
        requester: A,
        classes: PathClasses::of(&[PathClass::Control, PathClass::Msg]),
        nonce: N,
        tid: 6,
    }
}

fn announced() -> TargetRole {
    let mut t = TargetRole::default();
    assert!(t.on_intent(A, 40, B, N, S(0)));
    t
}

#[test]
fn an_announced_offer_is_accepted_once() {
    let mut t = announced();
    let p = policy();
    let (reply, v) = t.on_offer(offer(), ctx(&p), S(1));
    assert_eq!(reply, VolunteerControl::TunnelAccept { offer_id: 11 });
    let accepted = v.unwrap();
    assert_eq!(
        (accepted.attempt_id, accepted.forwarder, accepted.tid),
        (40, B, 6)
    );
    let (reply, v) = t.on_offer(offer(), ctx(&p), S(2));
    assert_eq!(reply, VolunteerControl::TunnelDecline { offer_id: 11 });
    assert_eq!(v, Err(OfferRefusal::NoIntent), "a replay finds no intent");
}

#[test]
fn a_volunteer_cannot_fabricate_a_tunnel_from_a_peer() {
    let mut t = TargetRole::default();
    let p = policy();
    assert_eq!(
        t.on_offer(offer(), ctx(&p), S(1)).1,
        Err(OfferRefusal::NoIntent)
    );
    let mut t = announced();
    let mut forged = offer();
    forged.nonce[3] ^= 1;
    assert_eq!(
        t.on_offer(forged, ctx(&p), S(1)).1,
        Err(OfferRefusal::NoIntent)
    );
    let mut other = offer();
    other.forwarder = 7;
    assert_eq!(
        t.on_offer(other, ctx(&p), S(1)).1,
        Err(OfferRefusal::NoIntent)
    );
}

#[test]
fn an_offer_after_the_intent_lifetime_is_declined() {
    let mut t = announced();
    let p = policy();
    assert_eq!(
        t.on_offer(offer(), ctx(&p), INTENT_LIFETIME).1,
        Err(OfferRefusal::NoIntent)
    );
}

#[test]
fn relay_only_never_accepts_peer_relaying() {
    let mut t = announced();
    let p = policy();
    let mut c = ctx(&p);
    c.relay_only = true;
    assert_eq!(t.on_offer(offer(), c, S(1)).1, Err(OfferRefusal::RelayOnly));
}

#[test]
fn each_condition_declines_and_leaves_the_intent_for_a_permitted_offer() {
    let p = policy();
    let never = PeerRelayUse::Never;
    let cases: [(OfferContext<'_>, OfferRefusal); 4] = [
        (
            OfferContext {
                all_at_version: false,
                ..ctx(&p)
            },
            OfferRefusal::BelowVersion,
        ),
        (ctx(&never), OfferRefusal::NotPermitted),
        (
            OfferContext {
                forwarder_in_scope: false,
                ..ctx(&p)
            },
            OfferRefusal::OutOfScope,
        ),
        (
            OfferContext {
                live_with_requester: false,
                ..ctx(&p)
            },
            OfferRefusal::NoSessionWithRequester,
        ),
    ];
    for (c, want) in cases {
        let mut t = announced();
        let (reply, v) = t.on_offer(offer(), c, S(1));
        assert_eq!(v, Err(want));
        assert_eq!(reply, VolunteerControl::TunnelDecline { offer_id: 11 });
        assert!(
            t.on_offer(offer(), ctx(&p), S(1)).1.is_ok(),
            "{want:?} burned the intent"
        );
    }
}
