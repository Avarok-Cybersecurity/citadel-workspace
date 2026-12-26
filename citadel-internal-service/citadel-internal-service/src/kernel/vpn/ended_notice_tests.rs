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
    let notice = about(Some("acme.example")).notice(VpnStopReason::WorkspaceAway.into());
    assert_eq!(notice.kind, NoticeKind::VpnTurnedOff);
    assert_eq!(notice.title, "VPN turned off");
    assert_eq!(
        notice.body,
        "acme.example couldn't be reached for 10 minutes. Blocking has ended."
    );
    assert_eq!(notice.target.account, "alice");
    assert_eq!(notice.target.open, "settings:vpn");
}

/// Only the workspace is blamed for the workspace: here the session was back, or never lost.
#[test]
fn an_exit_that_stayed_away_and_a_give_up_say_what_they_were() {
    let unnamed = about(None);
    let exit = unnamed.notice(VpnStopReason::ExitUnreachable.into());
    assert_eq!(
        exit.body,
        "The VPN server couldn't be reached for 10 minutes. Blocking has ended."
    );
    assert_eq!(
        unnamed.notice(LetGo::SignedOut).body,
        "You were signed out of your workspace. Blocking has ended."
    );
}
