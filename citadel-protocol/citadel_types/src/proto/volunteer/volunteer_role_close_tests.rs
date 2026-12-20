use std::time::Duration;

use super::volunteer_role_fixtures::*;
use super::*;

#[test]
fn closing_from_one_end_closes_the_other_and_only_ends_can_close() {
    let (cfg, mut t, mut r) = rig();
    let (offer, tid_c) = offer_of(&r.on_request(&cfg, &mut t, req(8), VIEW, 0, MS(0)));
    let tid_a = match r.on_accept(C, offer, Some(MS(1))).out[0].msg {
        VolunteerControl::TunnelReady { tid, .. } => tid,
        _ => unreachable!(),
    };
    assert_eq!(
        r.on_close(&mut t, 9, tid_a, MS(2)),
        Step::default(),
        "a stranger"
    );
    assert_eq!(
        r.on_close(&mut t, C, tid_a, MS(2)),
        Step::default(),
        "C with A's tid"
    );
    assert_eq!(t.len(), 1);
    let step = r.on_close(&mut t, A, tid_a, MS(5));
    assert_eq!(
        step.out,
        [Outbound::now(
            C,
            VolunteerControl::TunnelClose { tid: tid_c }
        )]
    );
    match step.events.as_slice() {
        [VolunteerEvent::TunnelClosed(c)] => {
            assert_eq!(c.reason, TunnelCloseReason::EndpointClosed)
        }
        other => panic!("{other:?}"),
    }
    assert!(t.is_empty());
}

#[test]
fn a_full_table_refuses_with_the_same_answer() {
    let (_, _, mut r) = rig();
    let mut limits = VolunteerLimits::DEFAULTS;
    limits.network.tunnels = ResourceLimit {
        total: 1,
        per_peer: 1,
    };
    let one = VolunteerRelayConfig::new(
        limits,
        classes(),
        RelayScope::SameWorkspace,
        Duration::from_secs(60),
        10,
    )
    .unwrap();
    let mut t = TunnelTable::new(&one, MS(0));
    r.on_request(&one, &mut t, req(1), VIEW, 0, MS(0));
    let mut other = req(2);
    other.target = 4;
    let full = r.on_request(&one, &mut t, other, VIEW, 0, MS(1));
    assert_unavailable(&full, 2);
    assert_eq!(
        full.events,
        [VolunteerEvent::Refused {
            requester: A,
            reason: VolunteerRefusal::AtTunnelCap
        }]
    );
}
