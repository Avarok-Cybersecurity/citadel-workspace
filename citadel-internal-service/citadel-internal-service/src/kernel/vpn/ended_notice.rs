//! The native notice that the kill switch let go by itself: the person's traffic goes out without
//! the VPN from then on, and they may not be looking at the page.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_internal_service_types::{NativeNotice, NoticeKind, NoticeTarget};
use citadel_sdk::prelude::Ratchet;

use super::KILL_SWITCH_HOLD_SECS;
use crate::kernel::{CitadelWorkspaceService, Connection};

/// What a click opens: Settings, at VPN (the page's `open=settings:vpn` link target).
const OPEN_VPN_SETTINGS: &str = "settings:vpn";

/// Why blocking ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LetGo {
    /// The tunnel stopped by itself at its limit.
    AtTheLimit(VpnStopReason),
    /// The agent gave the session up, which can come moments before the limit.
    SignedOut,
}

impl From<VpnStopReason> for LetGo {
    fn from(why: VpnStopReason) -> Self {
        Self::AtTheLimit(why)
    }
}

/// The account the notice is about, as its session held it.
#[derive(Debug, Clone)]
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

    pub(crate) fn notice(&self, why: LetGo) -> NativeNotice {
        let minutes = KILL_SWITCH_HOLD_SECS / 60;
        let workspace = self.server_host.as_deref();
        let happened = match why {
            LetGo::AtTheLimit(VpnStopReason::WorkspaceAway) => format!(
                "{} couldn't be reached for {minutes} minutes.",
                workspace.unwrap_or("Your workspace")
            ),
            LetGo::AtTheLimit(_) => {
                format!("The VPN server couldn't be reached for {minutes} minutes.")
            }
            LetGo::SignedOut => format!(
                "You were signed out of {}.",
                workspace.unwrap_or("your workspace")
            ),
        };
        NativeNotice {
            cid: self.cid,
            kind: NoticeKind::VpnTurnedOff,
            title: "VPN turned off".to_string(),
            body: format!("{happened} Blocking has ended."),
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

/// The agent gave up session `cid`, whose tunnel ends with it: says so where that ends a block a
/// person turned on. A machine its start-up file runs says it in the log (`protection`).
pub(crate) fn on_give_up<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    removed: &Connection<R>,
) {
    let blocked = removed.vpn_tunnel.as_ref().is_some_and(|t| t.is_blocking());
    if blocked && this.vpn_startup.is_none() {
        let about = About::of(cid, removed);
        this.notices.send_notice(&about.notice(LetGo::SignedOut));
    }
}

#[cfg(test)]
#[path = "ended_notice_tests.rs"]
mod tests;
