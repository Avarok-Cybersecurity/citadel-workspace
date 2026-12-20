use std::time::Duration;

use super::*;
use crate::proto::{PathClass, PathClasses};

fn ask() -> TunnelAsk {
    TunnelAsk {
        requester: 1,
        target: 3,
        classes: PathClasses::of(&[PathClass::Control, PathClass::Msg]),
        requester_leg: LegState::Direct,
        target_leg: LegState::Direct,
        in_scope: true,
        all_at_version: true,
        outstanding_for_pair: false,
    }
}

fn decide(cfg: &VolunteerRelayConfig, open: usize, a: &TunnelAsk) -> Admission {
    admit(cfg, open, a, &mut RequestLimiter::default(), Duration::ZERO)
}

fn refused(a: TunnelAsk) -> Admission {
    decide(&VolunteerRelayConfig::CONSERVATIVE, 0, &a)
}

#[test]
fn a_request_meeting_every_rule_is_admitted_for_the_offered_classes() {
    let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
    assert_eq!(refused(ask()), Admission::Admit { classes });
    let wants_media = TunnelAsk {
        classes: PathClasses::ALL,
        ..ask()
    };
    let granted = PathClasses::of(&[PathClass::Control, PathClass::Msg, PathClass::File]);
    assert_eq!(
        refused(wants_media),
        Admission::Admit { classes: granted },
        "media is not granted by a volunteer that has not opted into calls"
    );
}

#[test]
fn each_rule_refuses_with_its_own_reason() {
    use VolunteerRefusal::*;
    assert_eq!(
        decide(&VolunteerRelayConfig::DISABLED, 0, &ask()),
        Admission::Refuse(Disabled)
    );
    assert_eq!(
        refused(TunnelAsk {
            outstanding_for_pair: true,
            ..ask()
        }),
        Admission::Refuse(Outstanding)
    );
    assert_eq!(
        refused(TunnelAsk {
            all_at_version: false,
            ..ask()
        }),
        Admission::Refuse(BelowVersion)
    );
    assert_eq!(
        refused(TunnelAsk {
            target_leg: LegState::NotMyPeer,
            ..ask()
        }),
        Admission::Refuse(NotMyPeer)
    );
    assert_eq!(
        refused(TunnelAsk {
            requester_leg: LegState::NotMyPeer,
            ..ask()
        }),
        Admission::Refuse(NotMyPeer)
    );
    assert_eq!(
        refused(TunnelAsk {
            target_leg: LegState::NotDirect,
            ..ask()
        }),
        Admission::Refuse(NoDirectLeg)
    );
    assert_eq!(
        refused(TunnelAsk {
            requester_leg: LegState::NotDirect,
            ..ask()
        }),
        Admission::Refuse(NoDirectLeg)
    );
    assert_eq!(
        refused(TunnelAsk {
            in_scope: false,
            ..ask()
        }),
        Admission::Refuse(OutOfScope)
    );
    let media_only = TunnelAsk {
        classes: PathClasses::of(&[PathClass::Media]),
        ..ask()
    };
    assert_eq!(refused(media_only), Admission::Refuse(ClassesNotOffered));
    let control_only = TunnelAsk {
        classes: PathClasses::of(&[PathClass::Control]),
        ..ask()
    };
    assert_eq!(refused(control_only), Admission::Refuse(ClassesNotOffered));
    assert_eq!(
        decide(&VolunteerRelayConfig::CONSERVATIVE, 4, &ask()),
        Admission::Refuse(AtTunnelCap)
    );
    assert!(matches!(
        decide(&VolunteerRelayConfig::CONSERVATIVE, 3, &ask()),
        Admission::Admit { .. }
    ));
}

#[test]
fn every_request_counts_against_the_limit_whether_or_not_the_target_is_known() {
    let cfg = VolunteerRelayConfig::CONSERVATIVE;
    let mut limiter = RequestLimiter::default();
    let unknown = TunnelAsk {
        target_leg: LegState::NotMyPeer,
        ..ask()
    };
    for _ in 0..cfg.requests_per_minute() {
        assert_eq!(
            admit(&cfg, 0, &unknown, &mut limiter, Duration::ZERO),
            Admission::Refuse(VolunteerRefusal::NotMyPeer)
        );
    }
    assert_eq!(
        admit(&cfg, 0, &ask(), &mut limiter, Duration::ZERO),
        Admission::Refuse(VolunteerRefusal::RateLimited),
        "probing unknown targets spent the allowance"
    );
}

#[test]
fn every_refusal_is_the_same_answer_on_the_wire() {
    use VolunteerRefusal::*;
    for r in [
        Disabled,
        RateLimited,
        Outstanding,
        BelowVersion,
        NotMyPeer,
        NoDirectLeg,
        OutOfScope,
        ClassesNotOffered,
        AtTunnelCap,
    ] {
        assert_eq!(
            WireAnswer::of(&Admission::Refuse(r)),
            WireAnswer::Unavailable
        );
    }
    let admitted = Admission::Admit {
        classes: PathClasses::ALL,
    };
    assert_eq!(WireAnswer::of(&admitted), WireAnswer::Proceed);
}

#[test]
fn the_unavailable_delay_spans_its_whole_window() {
    assert_eq!(WireAnswer::delay(0), WireAnswer::MIN_DELAY);
    assert_eq!(WireAnswer::delay(600), WireAnswer::MAX_DELAY);
    assert_eq!(WireAnswer::delay(601), WireAnswer::MIN_DELAY);
    for e in [1, 77, 12_345, u32::MAX] {
        let d = WireAnswer::delay(e);
        assert!(
            (WireAnswer::MIN_DELAY..=WireAnswer::MAX_DELAY).contains(&d),
            "{d:?}"
        );
    }
}
