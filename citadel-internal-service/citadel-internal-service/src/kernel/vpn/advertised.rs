//! The workspace server's advertised VPN servers as this agent accepts them (docs/plans/vpn/03
//! §3.4): the signed list in the server's `Hello` on the session's client-server lane, verified
//! under the server key the account pinned, for the workspace its link resumes under, with a
//! serial no lower than the last this device accepted, and not expired. Only then are its
//! entries offered. Pure but for the serial store it is handed.

use citadel_identity::{verify_vpn_list, MlDsa65Pk};
use citadel_internal_service_types::vpn::{VpnOfferedServer, VpnRecords, VpnServerSource};
use citadel_sdk::citadel_negotiation::{Hello, SettingId};
use citadel_sdk::vpn::citadel_vpn::{accept_list, AdvertisedList, Records, VpnHelloBody};
use std::collections::BTreeMap;

use super::consents::Consents;
use super::store::StoreError;
use crate::kernel::conversations::kv::ConversationKv;

/// The last serial accepted per workspace (hex of its identity digest), on this device.
pub(crate) const SERIALS_KEY: &str = "agent:vpn-list-serials";

/// Why the server's `Hello` gave this session no servers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum NotAccepted {
    /// An account registered with a typed password pinned no server key: nothing can verify.
    NoPinnedKey,
    /// The link resumes under no server identity, so no workspace to hold the list to.
    NoWorkspace,
    /// The list failed a check; the reason is logged.
    Refused(String),
}

/// The list in `hello`, if it carries one this session accepts. `Ok(None)`: the server sent none
/// (this account does not hold `UseVpn`, or the server signs no list).
pub(crate) fn check(
    hello: &Hello,
    server_pk: Option<&MlDsa65Pk>,
    workspace: Option<[u8; 32]>,
    last_serial: Option<u64>,
    now_ms: u64,
) -> Result<Option<AdvertisedList>, NotAccepted> {
    let Some(signed) = hello
        .body(SettingId::VPN)
        .and_then(|body| VpnHelloBody::decode(body).ok())
        .and_then(|body| body.advertised)
    else {
        return Ok(None);
    };
    let pk = server_pk.ok_or(NotAccepted::NoPinnedKey)?;
    let workspace = workspace.ok_or(NotAccepted::NoWorkspace)?;
    let verified = |bytes: &[u8], sig: &[u8]| verify_vpn_list(pk, bytes, sig).is_ok();
    accept_list(&signed, workspace, last_serial, now_ms, verified)
        .map(Some)
        .map_err(|why| NotAccepted::Refused(format!("{why:?}")))
}

/// The servers an accepted list names, in the admin's order; none without a list.
pub(crate) fn listed(list: Option<&AdvertisedList>) -> Vec<u64> {
    list.iter()
        .flat_map(|list| list.entries.iter().map(|entry| entry.cid))
        .collect()
}

/// The rows of "Handled by" for an accepted list, in the admin's order. A row not on the list
/// the account agreed to is marked new, and is never picked automatically until acknowledged.
pub(crate) fn offered(
    list: &AdvertisedList,
    consents: &Consents,
    server: Option<&str>,
) -> Vec<VpnOfferedServer> {
    list.entries
        .iter()
        .map(|entry| VpnOfferedServer {
            cid: entry.cid,
            label: entry.label.clone(),
            region: entry.region.clone(),
            source: VpnServerSource::Workspace,
            records: match entry.records {
                Records::Counts => VpnRecords::Counts,
                Records::Connections { days } => VpnRecords::Connections { days },
            },
            online: true,
            agreed: false,
            new_since_agreed: server.is_some_and(|s| consents.new_since_agreed(s, entry.cid)),
        })
        .collect()
}

/// The last serial this device accepted for `workspace`.
pub(crate) async fn last_serial(
    store: &dyn ConversationKv,
    workspace: &str,
) -> Result<Option<u64>, StoreError> {
    Ok(serials(store).await?.get(workspace).copied())
}

/// Records `serial` as the last accepted for `workspace`.
pub(crate) async fn accepted(
    store: &dyn ConversationKv,
    workspace: &str,
    serial: u64,
) -> Result<(), StoreError> {
    let mut all = serials(store).await?;
    all.insert(workspace.to_string(), serial);
    let bytes = serde_json::to_vec(&all).map_err(|why| StoreError::Io(why.to_string()))?;
    store.set(SERIALS_KEY, bytes).await.map_err(StoreError::Io)
}

/// A record this build cannot read is an error, never read as none: none would accept a replay.
async fn serials(store: &dyn ConversationKv) -> Result<BTreeMap<String, u64>, StoreError> {
    let Some(bytes) = store.get(SERIALS_KEY).await.map_err(StoreError::Io)? else {
        return Ok(BTreeMap::new());
    };
    serde_json::from_slice(&bytes)
        .map_err(|why| StoreError::Io(format!("{SERIALS_KEY} is unreadable: {why}")))
}

#[cfg(test)]
#[path = "advertised_tests.rs"]
mod tests;
