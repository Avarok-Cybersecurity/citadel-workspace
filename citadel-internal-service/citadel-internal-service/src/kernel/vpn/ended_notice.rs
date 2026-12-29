//! The native notice that the kill switch let go by itself: the person's traffic goes out without
//! the VPN from then on, and they may not be looking at the page.

use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_internal_service_types::{NativeNotice, NoticeKind, NoticeTarget};
use citadel_sdk::prelude::Ratchet;

use super::KILL_SWITCH_HOLD_SECS;
use crate::kernel::Connection;

/// What a click opens: Settings, at VPN (the page's `open=settings:vpn` link target).
const OPEN_VPN_SETTINGS: &str = "settings:vpn";

/// What keeps the person's traffic again, after an end they were not told of.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Again {
    Tunnel,
    Block,
}

/// The account the notice is about, as its session held it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct About {
    cid: u64,
    account: String,
    server_host: Option<String>,
}

impl About {
    pub(crate) fn of<R: Ratchet>(cid: u64, conn: &Connection<R>) -> Self {
        Self {
            cid,
            account: conn.username.clone(),
            server_host: conn.server_host.clone(),
        }
    }

    /// A block nobody signed in is there for: the notice names no account.
    pub(crate) fn nobody() -> Self {
        Self {
            cid: 0,
            account: String::new(),
            server_host: None,
        }
    }

    pub(crate) fn notice(&self, why: VpnStopReason) -> NativeNotice {
        let minutes = KILL_SWITCH_HOLD_SECS / 60;
        let workspace = self.server_host.as_deref();
        let workspace = workspace.unwrap_or("Your workspace");
        let outside = "traffic leaves without the VPN";
        let body = match why {
            VpnStopReason::WorkspaceAway => format!(
                "{workspace} couldn't be reached for {minutes} minutes. Blocking has ended."
            ),
            VpnStopReason::WorkspaceKeyChanged => format!(
                "{workspace}'s server presented a different key than the one this account knows. \
                 Check with the person who runs {workspace} before you turn the VPN on again. \
                 Blocking ended after {minutes} minutes: {outside}."
            ),
            VpnStopReason::WorkspaceNotConfirmed => format!(
                "A server answered for {workspace} without its key, so it could not be \
                 confirmed. Blocking ended after {minutes} minutes: {outside}."
            ),
            VpnStopReason::WorkspaceKeyUnreadable => format!(
                "The key this device keeps for {workspace} could not be read. Blocking ended after \
                 {minutes} minutes: {outside}."
            ),
            VpnStopReason::AgentSilent => format!(
                "Citadel did not respond for {minutes} minutes. Blocking has ended: {outside}."
            ),
            // Only an absent workspace has a limit; any other reason says no more than it knows.
            _ => "The VPN stopped. Blocking has ended.".to_string(),
        };
        self.saying("VPN turned off", body)
    }

    /// The same, told late: `again` is what keeps the traffic since.
    pub(crate) fn notice_of_then(&self, why: VpnStopReason, again: Again) -> NativeNotice {
        let minutes = KILL_SWITCH_HOLD_SECS / 60;
        let workspace = self.server_host.as_deref().unwrap_or("your workspace");
        let reason = match why {
            VpnStopReason::WorkspaceAway => {
                format!("{workspace} couldn't be reached for {minutes} minutes")
            }
            VpnStopReason::WorkspaceKeyChanged => format!(
                "{workspace}'s server presented a different key than the one this account knows"
            ),
            VpnStopReason::WorkspaceNotConfirmed => format!(
                "a server answered for {workspace} without its key, so it could not be confirmed"
            ),
            VpnStopReason::WorkspaceKeyUnreadable => {
                format!("the key this device keeps for {workspace} could not be read")
            }
            VpnStopReason::AgentSilent => {
                format!("Citadel did not respond for {minutes} minutes")
            }
            _ => "the VPN stopped".to_string(),
        };
        let now = match again {
            Again::Tunnel => "The VPN is on again.",
            Again::Block => "Blocking is on again.",
        };
        let body = format!(
            "Blocking ended for a while because {reason}. Traffic could leave without the VPN. {now}"
        );
        self.saying("VPN was off for a while", body)
    }

    fn saying(&self, title: &str, body: String) -> NativeNotice {
        NativeNotice {
            cid: self.cid,
            kind: NoticeKind::VpnTurnedOff,
            title: title.to_string(),
            body,
            target: NoticeTarget {
                account: self.account.clone(),
                server_host: self.server_host.clone(),
                open: OPEN_VPN_SETTINGS.to_string(),
            },
            id: None,
            request_id: None,
        }
    }
}

#[cfg(test)]
#[path = "ended_notice_tests.rs"]
mod tests;
