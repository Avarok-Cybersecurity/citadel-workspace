//! What one click on a switch outside the page acts on: the account, and the server it is turned
//! on with. Pure.

use citadel_internal_service_types::vpn::{VpnFailureReason, VpnServerChoice, VpnServerSource};
use citadel_internal_service_types::VpnView;

use crate::kernel::vpn::tunnel::handle::automatic_server;

/// A signed-in account.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct SignedIn {
    pub(super) cid: u64,
    /// Its VPN is turned on, whatever became of it.
    pub(super) on: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Acting {
    Account(u64),
    /// The computer's VPN is of an account that is not signed in now.
    SignedOut,
    Nobody,
}

/// `holder`: the account whose tunnel has the computer's VPN now. `last`: the one that last
/// turned it on.
pub(super) fn account(accounts: &[SignedIn], holder: Option<u64>, last: Option<u64>) -> Acting {
    let signed_in = |cid: &u64| accounts.iter().any(|account| account.cid == *cid);
    if let Some(holder) = holder {
        return match signed_in(&holder) {
            true => Acting::Account(holder),
            false => Acting::SignedOut,
        };
    }
    let on = accounts.iter().find(|account| account.on).map(|on| on.cid);
    let first = || accounts.iter().map(|account| account.cid).min();
    let picked = on.or(last.filter(signed_in)).or_else(first);
    picked.map_or(Acting::Nobody, Acting::Account)
}

/// The server to turn the VPN on with, of those the account may use without being asked anything:
/// the one it used last, then its workspace's own, then a person it agreed to.
pub(super) fn server(view: &VpnView) -> Result<VpnServerChoice, VpnFailureReason> {
    let usable = |choice: VpnServerChoice| match choice {
        VpnServerChoice::Automatic => {
            automatic_server(view.workspace_agreed, &view.offered).is_some()
        }
        VpnServerChoice::WorkspaceServer { cid } => {
            view.workspace_agreed
                && view.offered.iter().any(|row| {
                    row.cid == cid
                        && row.source == VpnServerSource::Workspace
                        && !row.new_since_agreed
                        && row.records_due.is_none()
                })
        }
        VpnServerChoice::Person { cid } => view.offered.iter().any(|row| {
            row.cid == cid
                && row.source == VpnServerSource::Person
                && row.agreed
                && row.records_due.is_none()
        }),
    };
    let people = view.offered.iter().map(|row| row.cid);
    let people = people.map(|cid| VpnServerChoice::Person { cid });
    let order = [view.settings.server, VpnServerChoice::Automatic];
    let found = order.into_iter().chain(people).find(|c| usable(*c));
    let agreed_but_for_records = view.offered.iter().find_map(|row| {
        let agreed = match row.source {
            VpnServerSource::Workspace => view.workspace_agreed && !row.new_since_agreed,
            VpnServerSource::Person => row.agreed,
        };
        let (cid, days) = (row.cid, row.records_due.filter(|_| agreed)?);
        Some(VpnFailureReason::RecordsNotAgreed { cid, days })
    });
    found.ok_or_else(|| match view.offered.is_empty() {
        true => VpnFailureReason::NotOffered,
        false => agreed_but_for_records.unwrap_or(VpnFailureReason::NoConsent),
    })
}

#[cfg(test)]
#[path = "pick_tests.rs"]
mod tests;
