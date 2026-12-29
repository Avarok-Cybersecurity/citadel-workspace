//! The native notice that the VPN stopped by itself: the person's traffic goes out without it from
//! then on, and they may not be looking at the page.

use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_internal_service_types::{NativeNotice, NoticeKind, NoticeTarget};
use citadel_sdk::prelude::Ratchet;
use citadel_vpn_helper_client::wire::SILENT_TUNNEL_ENDS_AFTER_SECS;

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

    /// A tunnel nobody signed in is there for: the notice names no account.
    pub(crate) fn nobody() -> Self {
        Self {
            cid: 0,
            account: String::new(),
            server_host: None,
        }
    }

    pub(crate) fn notice(&self, why: VpnStopReason) -> NativeNotice {
        let body = format!(
            "{} Your traffic leaves without the VPN.",
            what_happened(why)
        );
        self.saying("The VPN stopped", body)
    }

    /// The same, told late: `again` is what keeps the traffic since.
    pub(crate) fn notice_of_then(&self, why: VpnStopReason, again: Again) -> NativeNotice {
        let now = match again {
            Again::Tunnel => "The VPN is on again.",
            Again::Block => "This computer's internet is blocked again.",
        };
        let body = format!(
            "{} For a while your traffic could leave without the VPN. {now}",
            what_happened(why)
        );
        self.saying("The VPN was off for a while", body)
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

fn what_happened(why: VpnStopReason) -> String {
    match why {
        VpnStopReason::AgentSilent => format!(
            "Citadel did not respond for {} minutes, so the VPN was turned off.",
            SILENT_TUNNEL_ENDS_AFTER_SECS / 60
        ),
        // Said of nothing else: no other reason leaves the person's traffic outside.
        _ => "The VPN stopped on this computer, and Citadel could not find out why.".to_owned(),
    }
}

#[cfg(test)]
#[path = "ended_notice_tests.rs"]
mod tests;
