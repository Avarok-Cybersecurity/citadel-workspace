use super::*;

fn about(server_host: Option<&str>) -> About {
    About {
        cid: 7,
        account: "alice".into(),
        server_host: server_host.map(Into::into),
    }
}

#[test]
fn it_says_that_the_vpn_stopped_why_and_where_traffic_goes() {
    let notice = about(Some("acme.example")).notice(VpnStopReason::AgentSilent);
    assert_eq!(notice.kind, NoticeKind::VpnTurnedOff);
    assert_eq!(notice.title, "The VPN stopped");
    assert_eq!(
        notice.body,
        "Citadel did not respond for 10 minutes, so the VPN was turned off. Your traffic leaves \
         without the VPN."
    );
    assert_eq!(notice.target.account, "alice");
    assert_eq!(notice.target.open, "settings:vpn");
    assert_eq!(
        about(None).notice(VpnStopReason::NothingInForce).body,
        "The VPN stopped on this computer, and Citadel could not find out why. Your traffic \
         leaves without the VPN."
    );
}

#[test]
fn told_late_it_is_in_the_past_and_says_what_is_on_again() {
    let late = |why, again| about(Some("acme.example")).notice_of_then(why, again);
    let notice = late(VpnStopReason::AgentSilent, Again::Tunnel);
    assert_eq!(notice.title, "The VPN was off for a while");
    assert_eq!(
        notice.body,
        "Citadel did not respond for 10 minutes, so the VPN was turned off. For a while your \
         traffic could leave without the VPN. The VPN is on again."
    );
    assert_eq!(
        late(VpnStopReason::NothingInForce, Again::Block).body,
        "The VPN stopped on this computer, and Citadel could not find out why. For a while your \
         traffic could leave without the VPN. This computer's internet is blocked again."
    );
}
