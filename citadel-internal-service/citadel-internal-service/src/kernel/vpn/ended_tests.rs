use super::*;

fn ready(why: Why) -> HelperStatus {
    HelperStatus::Ready {
        blocking: false,
        ended: Some(Ended {
            tunnel: 7,
            why,
            secs_ago: 90,
            on_disk: true,
        }),
    }
}

#[test]
fn only_the_persons_own_turn_off_needs_no_notice() {
    for (why, said) in [
        (Why::TurnedOff, None),
        (Why::AgentSilent, Some(VpnStopReason::AgentSilent)),
    ] {
        let ended = told_by(&ready(why));
        assert_eq!(turned_off(ended), said.is_none(), "{why:?}");
        assert_eq!(reason(why), said);
    }
    assert_eq!(told_by(&HelperStatus::Busy), None);
}
