use super::volunteer_role_fixtures::*;
use super::*;

#[test]
fn an_admitted_request_reserves_a_tunnel_and_offers_it_to_the_target() {
    let (cfg, mut t, mut r) = rig();
    let step = r.on_request(&cfg, &mut t, req(8), VIEW, 0, MS(0));
    let (_, tid_c) = offer_of(&step);
    assert_eq!(t.len(), 1, "reserved before the target answers");
    assert!(t
        .id_of(TunnelEnd {
            peer: C,
            tid: tid_c
        })
        .is_some());
    assert!(step.events.is_empty());
}

#[test]
fn acceptance_tells_the_requester_its_tunnel_id_and_raises_opened() {
    let (cfg, mut t, mut r) = rig();
    let (offer, tid_c) = offer_of(&r.on_request(&cfg, &mut t, req(8), VIEW, 0, MS(0)));
    let step = r.on_accept(C, offer, Some(MS(30)));
    let tid_a = match step.out.as_slice() {
        [Outbound {
            to: A,
            msg:
                VolunteerControl::TunnelReady {
                    req_id: 8,
                    tid,
                    peer_rtt,
                    mtu: 1247,
                },
            ..
        }] => {
            assert_eq!(*peer_rtt, Some(RttBucket::Under50Ms));
            *tid
        }
        other => panic!("{other:?}"),
    };
    let end_a = TunnelEnd {
        peer: A,
        tid: tid_a,
    };
    assert_eq!(
        t.destination(end_a),
        Some(TunnelEnd {
            peer: C,
            tid: tid_c
        })
    );
    assert!(matches!(
        step.events.as_slice(),
        [VolunteerEvent::TunnelOpened { .. }]
    ));
    assert_eq!(r.pending(), 0);
}

#[test]
fn only_the_offered_target_can_answer_an_offer() {
    let (cfg, mut t, mut r) = rig();
    let (offer, _) = offer_of(&r.on_request(&cfg, &mut t, req(8), VIEW, 0, MS(0)));
    assert_eq!(r.on_accept(A, offer, Some(MS(1))), Step::default());
    assert_eq!(r.on_decline(&mut t, 9, offer, 0, MS(1)), Step::default());
    assert_eq!(r.pending(), 1);
    assert_eq!(t.len(), 1);
}

#[test]
fn a_refusal_and_a_decline_look_the_same_to_the_requester() {
    let (cfg, mut t, mut r) = rig();
    let view = RequestView {
        target_leg: LegState::NotMyPeer,
        ..VIEW
    };
    let refused = r.on_request(&cfg, &mut t, req(1), view, 77, MS(0));
    assert_unavailable(&refused, 1);
    assert_eq!(
        refused.events,
        [VolunteerEvent::Refused {
            requester: A,
            reason: VolunteerRefusal::NotMyPeer
        }]
    );
    let (offer, _) = offer_of(&r.on_request(&cfg, &mut t, req(2), VIEW, 0, MS(0)));
    let declined = r.on_decline(&mut t, C, offer, 77, MS(1));
    assert_unavailable(&declined, 2);
    assert_eq!(
        refused.out[0].delay, declined.out[0].delay,
        "same entropy, same delay"
    );
    assert!(t.is_empty(), "the reservation is released");
}

#[test]
fn an_unanswered_offer_is_released_after_the_timeout() {
    let (cfg, mut t, mut r) = rig();
    r.on_request(&cfg, &mut t, req(4), VIEW, 0, MS(0));
    assert!(r.expire(&mut t, 0, OFFER_TIMEOUT - MS(1)).out.is_empty());
    assert_unavailable(&r.expire(&mut t, 0, OFFER_TIMEOUT), 4);
    assert!(t.is_empty());
    assert_eq!(r.pending(), 0);
}

#[test]
fn a_second_request_for_the_same_pair_waits_for_the_first() {
    let (cfg, mut t, mut r) = rig();
    r.on_request(&cfg, &mut t, req(1), VIEW, 0, MS(0));
    let second = r.on_request(&cfg, &mut t, req(2), VIEW, 0, MS(1));
    assert_unavailable(&second, 2);
    assert_eq!(
        second.events,
        [VolunteerEvent::Refused {
            requester: A,
            reason: VolunteerRefusal::Outstanding
        }]
    );
}

#[test]
fn a_leg_too_small_for_quic_refuses_without_reserving() {
    let (cfg, mut t, mut r) = rig();
    let step = r.on_request(
        &cfg,
        &mut t,
        req(3),
        RequestView { mtu: None, ..VIEW },
        0,
        MS(0),
    );
    assert_unavailable(&step, 3);
    assert_eq!(
        step.events,
        [VolunteerEvent::Refused {
            requester: A,
            reason: VolunteerRefusal::NoDirectLeg
        }]
    );
    assert!(t.is_empty());
}

#[test]
fn an_unmeasured_target_link_is_reported_as_unmeasured() {
    let (cfg, mut t, mut r) = rig();
    let (offer, _) = offer_of(&r.on_request(&cfg, &mut t, req(8), VIEW, 0, MS(0)));
    match &r.on_accept(C, offer, None).out[0].msg {
        VolunteerControl::TunnelReady { peer_rtt, .. } => assert_eq!(*peer_rtt, None),
        other => panic!("{other:?}"),
    }
}
