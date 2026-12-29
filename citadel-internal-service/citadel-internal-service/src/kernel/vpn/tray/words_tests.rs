use citadel_internal_service_types::vpn::VpnStopReason;

use super::super::test_support::{view, workspace};
use super::*;

fn stands(state: VpnState, blocking: bool) -> Said<String> {
    let mut now = view(vec![workspace(1)]);
    now.settings.enabled = true;
    now.status.state = state;
    now.status.server = Some(1);
    now.status.blocking = Some(blocking);
    line(&now)
}

#[test]
fn it_says_through_whom_only_once_it_is_on() {
    assert_eq!(stands(VpnState::Connecting, false).0, "Connecting");
    let on = stands(VpnState::Connected, true);
    assert_eq!(on, Said("On, through Server 1".into(), None));
    assert_eq!(line(&view(vec![])).0, "Off");
}

#[test]
fn it_is_connecting_until_it_is_on_or_something_stops_it() {
    let mut now = view(vec![workspace(1)]);
    assert!(!connecting(&now), "turned off");
    now.settings.enabled = true;
    for (state, expected) in [
        (VpnState::Off, true),
        (VpnState::Connecting, true),
        (VpnState::Connected, false),
        (VpnState::NetworkNeedsSignIn, false),
        (VpnState::Stopped(VpnStopReason::NotForYou), false),
    ] {
        now.status.state = state;
        assert_eq!(connecting(&now), expected, "{:?}", now.status.state);
    }
}

#[test]
fn a_switch_turned_off_stays_off_while_it_turns_off() {
    let mut now = view(vec![workspace(1)]);
    now.status.blocking = Some(true);
    now.status.state = VpnState::Blocked;
    assert!(switched_on(&now), "a click ends the block");
    now.status.state = VpnState::TurningOff { because: None };
    assert!(!switched_on(&now), "it is already ending");
}

#[test]
fn whatever_blocks_the_internet_is_said_to() {
    let again = |blocking| {
        stands(
            VpnState::Reconnecting {
                attempt: 1,
                next_try_ms: 1000,
                because: None,
            },
            blocking,
        )
    };
    let stopped = |blocking| stands(VpnState::Stopped(VpnStopReason::NotForYou), blocking);
    for said in [again(true), stopped(true), stands(VpnState::Blocked, true)] {
        assert!(said.0.contains("blocked"), "{said:?}");
    }
    for said in [again(false), stopped(false)] {
        assert!(!said.0.contains("blocked"), "{said:?}");
    }
}

#[test]
fn a_click_that_cannot_be_enough_says_what_is_missing() {
    let help = |why| refusal(why).1;
    assert_eq!(
        help(VpnFailureReason::NeedsHelper),
        Some(TrayVpnAction::AllowSupport)
    );
    assert_eq!(
        help(VpnFailureReason::NoConsent),
        Some(TrayVpnAction::OpenWorkspaces)
    );
    assert_ne!(
        refusal(VpnFailureReason::NoConsent).0,
        refusal(VpnFailureReason::NotOffered).0
    );
}
