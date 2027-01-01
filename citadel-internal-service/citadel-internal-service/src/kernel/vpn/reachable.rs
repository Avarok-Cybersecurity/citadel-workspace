//! Whether what a window wants to turn on could be used at all.

use citadel_internal_service_types::vpn::{VpnFailureReason, VpnServerChoice};
use citadel_internal_service_types::VpnSettings;

use super::consents::Consents;
use super::respond::Context;

/// Whether the chosen server can be used now: a workspace's must be offered and agreed to.
/// Automatic picks among the workspace's servers, so it needs the agreement too, and one of them
/// shown when it was given: a save no tunnel could ever act on is refused, never kept.
pub(super) fn reachable(
    cx: &Context<'_>,
    settings: &VpnSettings,
    consents: &Consents,
) -> Result<(), VpnFailureReason> {
    let agreed = cx
        .server
        .is_some_and(|server| consents.workspace_for(server).is_some());
    let all_new = cx.server.is_some_and(|server| {
        cx.workspace_servers
            .iter()
            .all(|cid| consents.new_since_agreed(server, *cid))
    });
    match settings.server {
        VpnServerChoice::Automatic if cx.workspace_servers.is_empty() => {
            Err(VpnFailureReason::NotOffered)
        }
        VpnServerChoice::Automatic if !agreed => Err(VpnFailureReason::NoConsent),
        VpnServerChoice::Automatic if all_new => Err(VpnFailureReason::NotOffered),
        VpnServerChoice::WorkspaceServer { cid } if !cx.workspace_servers.contains(&cid) => {
            Err(VpnFailureReason::NotOffered)
        }
        VpnServerChoice::WorkspaceServer { .. } if !agreed => Err(VpnFailureReason::NoConsent),
        // One not connected now is reached first, and held to the agreement then.
        VpnServerChoice::Person { cid }
            if cx
                .people
                .iter()
                .any(|p| p.cid == cid && !consents.covers(cid, &p.terms)) =>
        {
            Err(VpnFailureReason::NoConsent)
        }
        _ => records_agreed(cx, settings.server, consents),
    }
}

/// Whether the chosen server keeps no more than the account agreed to. Automatic needs one that
/// does not.
fn records_agreed(
    cx: &Context<'_>,
    chosen: VpnServerChoice,
    consents: &Consents,
) -> Result<(), VpnFailureReason> {
    let due = |cid: u64| {
        let days = consents.records.due(cid, cx.stated(cid)?)?;
        Some(VpnFailureReason::RecordsNotAgreed { cid, days })
    };
    let new = |cid: u64| {
        cx.server
            .is_some_and(|server| consents.new_since_agreed(server, cid))
    };
    let refused = match chosen {
        VpnServerChoice::WorkspaceServer { cid } | VpnServerChoice::Person { cid } => due(cid),
        VpnServerChoice::Automatic => {
            let may = cx.workspace_servers.iter().filter(|cid| !new(**cid));
            let due: Option<Vec<_>> = may.map(|cid| due(*cid)).collect();
            due.and_then(|due| due.into_iter().next())
        }
    };
    refused.map_or(Ok(()), Err)
}
