use super::*;

fn about(server_host: Option<&str>) -> About {
    About {
        cid: 7,
        account: "alice".into(),
        server_host: server_host.map(Into::into),
    }
}

#[test]
fn the_limit_is_said_with_the_workspace_and_the_ten_minutes() {
    let notice = about(Some("acme.example")).notice(VpnStopReason::WorkspaceAway);
    assert_eq!(notice.kind, NoticeKind::VpnTurnedOff);
    assert_eq!(notice.title, "VPN turned off");
    assert_eq!(
        notice.body,
        "acme.example couldn't be reached for 10 minutes. Blocking has ended."
    );
    assert_eq!(notice.target.account, "alice");
    assert_eq!(notice.target.open, "settings:vpn");
}

/// Control: say every end alike, and a changed key reads as an outage.
#[test]
fn a_changed_key_and_a_missing_one_are_told_from_an_outage_and_each_says_that_traffic_leaves() {
    let body = |why| about(Some("acme.example")).notice(why).body;
    assert_eq!(
        body(VpnStopReason::WorkspaceKeyChanged),
        "acme.example's server presented a different key than the one this account knows. Check \
         with the person who runs acme.example before you turn the VPN on again. Blocking ended \
         after 10 minutes: traffic leaves without the VPN."
    );
    assert_eq!(
        body(VpnStopReason::WorkspaceNotConfirmed),
        "A server answered for acme.example without its key, so it could not be confirmed. \
         Blocking ended after 10 minutes: traffic leaves without the VPN."
    );
    assert_eq!(
        body(VpnStopReason::AgentSilent),
        "Citadel did not respond for 10 minutes. Blocking has ended: traffic leaves without the \
         VPN."
    );
}

#[test]
fn told_late_it_is_in_the_past_and_says_what_is_on_again() {
    let late = |why, again| about(Some("acme.example")).notice_of_then(why, again);
    let notice = late(VpnStopReason::AgentSilent, Again::Tunnel);
    assert_eq!(notice.title, "VPN was off for a while");
    assert_eq!(
        notice.body,
        "Blocking ended for a while because Citadel did not respond for 10 minutes. Traffic could \
         leave without the VPN. The VPN is on again."
    );
    assert_eq!(
        late(VpnStopReason::WorkspaceAway, Again::Block).body,
        "Blocking ended for a while because acme.example couldn't be reached for 10 minutes. \
         Traffic could leave without the VPN. Blocking is on again."
    );
}
