//! The three roles exchanging their messages, as the wire would carry them.

use std::time::Duration;

use super::*;
use crate::proto::{PathClass, PathClasses};

const MS: fn(u64) -> Duration = Duration::from_millis;
const A: u64 = 1;
const B: u64 = 2;
const C: u64 = 3;

struct Net {
    a: RequesterRole,
    b: VolunteerRole,
    c: TargetRole,
    table: TunnelTable,
    cfg: VolunteerRelayConfig,
    policy: PeerRelayUse,
}

fn net() -> Net {
    let cfg = VolunteerRelayConfig::CONSERVATIVE;
    Net {
        a: RequesterRole::default(),
        b: VolunteerRole::default(),
        c: TargetRole::default(),
        table: TunnelTable::new(&cfg, MS(0)),
        cfg,
        policy: PeerRelayUse::Volunteers(RelayScope::SameWorkspace),
    }
}

const VIEW: RequestView = RequestView {
    requester_leg: LegState::Direct,
    target_leg: LegState::Direct,
    in_scope: true,
    all_at_version: true,
    mtu: Some(1247),
};

/// Delivers one message from `from`, returning whatever it causes.
fn deliver(n: &mut Net, from: u64, out: Outbound, now: Duration) -> Vec<(u64, Outbound)> {
    let policy = n.policy.clone();
    let ctx = OfferContext {
        policy: &policy,
        relay_only: false,
        forwarder_in_scope: true,
        live_with_requester: true,
        all_at_version: true,
    };
    let at = |to: u64, step: Step| step.out.into_iter().map(|o| (to, o)).collect::<Vec<_>>();
    match (out.to, out.msg) {
        (
            C,
            VolunteerControl::RelayIntent {
                attempt_id,
                forwarder,
                nonce,
            },
        ) => {
            assert!(n.c.on_intent(from, attempt_id, forwarder, nonce, now));
            vec![]
        }
        (
            B,
            VolunteerControl::TunnelRequest {
                req_id,
                target,
                classes,
                nonce,
                ..
            },
        ) => {
            let req = IncomingRequest {
                requester: from,
                req_id,
                target,
                classes,
                nonce,
            };
            at(B, n.b.on_request(&n.cfg, &mut n.table, req, VIEW, 0, now))
        }
        (
            C,
            VolunteerControl::TunnelOffer {
                offer_id,
                from: requester,
                classes,
                nonce,
                tid,
            },
        ) => {
            let offer = IncomingOffer {
                forwarder: from,
                offer_id,
                requester,
                classes,
                nonce,
                tid,
            };
            let (reply, _) = n.c.on_offer(offer, ctx, now);
            vec![(C, Outbound::now(B, reply))]
        }
        (B, VolunteerControl::TunnelAccept { offer_id }) => {
            at(B, n.b.on_accept(from, offer_id, Some(MS(12))))
        }
        (B, VolunteerControl::TunnelDecline { offer_id }) => {
            at(B, n.b.on_decline(&mut n.table, from, offer_id, 0, now))
        }
        other => panic!("unexpected delivery {other:?}"),
    }
}

fn run(n: &mut Net, mut queue: Vec<(u64, Outbound)>) -> Vec<VolunteerControl> {
    let mut to_a = vec![];
    while let Some((from, out)) = queue.pop() {
        if out.to == A {
            to_a.push(out.msg);
            continue;
        }
        queue.extend(deliver(n, from, out, MS(5)));
    }
    to_a
}

fn ask<'a>(policy: &'a PeerRelayUse, nonce: RelayNonce) -> AttemptAsk<'a> {
    AttemptAsk {
        target: C,
        forwarder: B,
        classes: PathClasses::of(&[PathClass::Control, PathClass::File]),
        est_kbps: 500,
        nonce,
        policy,
        relay_only: false,
        all_at_version: true,
    }
}

#[test]
fn a_consented_tunnel_comes_up_and_joins_both_ends() {
    let mut n = net();
    let policy = n.policy.clone();
    let sent = n.a.start(ask(&policy, [1; 32]), MS(0)).unwrap();
    // The intent must reach C before B's offer does: send it first.
    let replies = run(&mut n, sent.iter().rev().map(|o| (A, o.clone())).collect());
    let [VolunteerControl::TunnelReady {
        req_id,
        tid,
        peer_rtt,
        mtu,
    }] = replies.as_slice()
    else {
        panic!("{replies:?}");
    };
    let ready = n.a.on_ready(B, *req_id, *tid, *peer_rtt, *mtu).unwrap();
    let a_end = TunnelEnd {
        peer: A,
        tid: ready.tid,
    };
    let c_end = n.table.destination(a_end).expect("A's end leads somewhere");
    assert_eq!(c_end.peer, C);
}

#[test]
fn a_request_without_the_intent_comes_back_unavailable() {
    let mut n = net();
    let policy = n.policy.clone();
    let [_intent, request] = n.a.start(ask(&policy, [1; 32]), MS(0)).unwrap();
    let replies = run(&mut n, vec![(A, request)]);
    assert!(matches!(
        replies.as_slice(),
        [VolunteerControl::Unavailable { .. }]
    ));
    assert!(n.table.is_empty());
}
