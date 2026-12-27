use super::*;

fn ready(why: Why) -> HelperStatus {
    HelperStatus::Ready {
        hold_left_secs: None,
        ended: Some(Ended {
            tunnel: 7,
            why,
            secs_ago: 90,
        }),
    }
}

/// Control: give the person's own turn-off a reason too, and they are told that their VPN failed.
#[test]
fn only_the_persons_own_turn_off_needs_no_notice() {
    for (why, said) in [
        (Why::TurnedOff, None),
        (Why::WorkspaceAway, Some(VpnStopReason::WorkspaceAway)),
        (Why::AgentSilent, Some(VpnStopReason::AgentSilent)),
        (Why::AgentGone, Some(VpnStopReason::AgentSilent)),
        (Why::Unread, Some(VpnStopReason::HelperRefused)),
    ] {
        let ended = told_by(&ready(why));
        assert_eq!(turned_off(ended), said.is_none(), "{why:?}");
        assert_eq!(reason(why), said);
    }
    assert_eq!(told_by(&HelperStatus::Busy), None);
}
