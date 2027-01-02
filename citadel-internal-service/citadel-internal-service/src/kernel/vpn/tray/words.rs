//! How the VPN stands, in one short sentence for a switch outside the page. Pure. What is blocked is
//! "traffic", true of all of it and of a person's chosen networks alike.

use citadel_internal_service_types::vpn::{VpnFailureReason, VpnState, VpnStatus};
use citadel_internal_service_types::{TrayVpnAction, VpnView};

/// A sentence, and what helps where a click on the switch does not.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Said<S>(pub(super) S, pub(super) Option<TrayVpnAction>);

pub(super) const SIGN_IN: Said<&str> = Said(
    "Sign in to use the VPN",
    Some(TrayVpnAction::OpenWorkspaces),
);
pub(super) const BLOCKED: &str = "Traffic is blocked. Turn off to end that";
/// The VPN may still be on.
pub(super) const NOT_OFF: Said<&str> = Said(
    "VPN support did not answer. The VPN may still block",
    Some(TrayVpnAction::OpenWorkspaces),
);
const SEE_WHY: &str = "The VPN stopped. Citadel says why";
const OPEN: Option<TrayVpnAction> = Some(TrayVpnAction::OpenWorkspaces);

/// Whether a click turns it off: also where it only blocks, until it is on its way off.
pub(super) fn switched_on(view: &VpnView) -> bool {
    let ending = matches!(view.status.state, VpnState::TurningOff { because: None });
    view.settings.enabled || (view.status.blocking == Some(true) && !ending)
}

/// Whether `view`'s VPN is turned on and has neither connected nor met what stops it.
pub(super) fn connecting(view: &VpnView) -> bool {
    use VpnState::{ChangingServer, Connecting, Off};
    let on_its_way = matches!(view.status.state, Off | Connecting | ChangingServer { .. });
    view.settings.enabled && on_its_way
}

/// How `view`'s VPN stands.
pub(super) fn line(view: &VpnView) -> Said<String> {
    let VpnStatus {
        state,
        server,
        blocking,
        ..
    } = &view.status;
    let blocked = *blocking == Some(true);
    let alone = |line: &str| Said(line.to_owned(), None);
    match state {
        VpnState::Off if view.settings.enabled => Said("No server to connect to yet".into(), OPEN),
        VpnState::Off => alone("Off"),
        VpnState::WaitingForPermission => Said(
            "Waiting for your permission".into(),
            Some(TrayVpnAction::AllowSupport),
        ),
        VpnState::Connecting | VpnState::ChangingServer { .. } => alone("Connecting"),
        VpnState::Connected | VpnState::Limited => {
            let through = view.offered.iter().find(|row| Some(row.cid) == *server);
            match through {
                Some(row) => Said(format!("On, through {}", row.label), None),
                None => alone("On"),
            }
        }
        VpnState::Reconnecting { .. } if blocked => {
            alone("Reconnecting. Traffic is blocked until then")
        }
        VpnState::Reconnecting { .. } => alone("Reconnecting"),
        VpnState::Blocked => alone(BLOCKED),
        VpnState::Paused { .. } => Said("Paused".into(), OPEN),
        VpnState::Stopped(_) if blocked => Said(BLOCKED.into(), OPEN),
        VpnState::Stopped(_) => Said(SEE_WHY.into(), OPEN),
        VpnState::NetworkNeedsSignIn => alone("This network wants you to sign in first"),
        VpnState::AddressOverlap => Said(
            "Your network uses the same addresses. Citadel asks you".into(),
            OPEN,
        ),
        VpnState::TurningOff { because: None } => alone("Turning off"),
        VpnState::TurningOff { because: Some(_) } => {
            alone("Still turning off. Traffic may be blocked")
        }
    }
}

/// Why a click did nothing.
pub(super) fn refusal(why: VpnFailureReason) -> Said<&'static str> {
    use VpnFailureReason as Why;
    match why {
        Why::NotOffered => Said("Nobody offers you a VPN server right now", OPEN),
        Why::NoConsent
        | Why::OfferChanged
        | Why::RecordsNotAgreed { .. }
        | Why::TermsNotAccepted => Said(
            "Choose a server in Citadel once. Then this switch works",
            OPEN,
        ),
        Why::NeedsHelper
        | Why::HelperNotAllowed
        | Why::HelperPromptClosed
        | Why::HelperCannotAsk => Said(
            "Allow VPN support on this computer first",
            Some(TrayVpnAction::AllowSupport),
        ),
        Why::HelperInUse | Why::OnElsewhere { .. } => {
            Said("Another account on this computer uses the VPN", None)
        }
        Why::NeedsPackage => Said("The VPN needs the installed Citadel package", OPEN),
        Why::LinuxTooOld { .. } => Said("This computer's Linux is too old for the VPN", None),
        Why::HelperRecoveryFailed { .. } => {
            Said("The last VPN is not cleaned up yet. Try again soon", OPEN)
        }
        Why::NotYourSession
        | Why::Unavailable
        | Why::NotBuilt
        | Why::NoDevice
        | Why::BadNetwork => Said("The VPN could not be turned on. Citadel says why", OPEN),
    }
}

#[cfg(test)]
#[path = "words_tests.rs"]
mod tests;
