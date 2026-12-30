//! The workspace server's advertised VPN servers as this agent accepts them (docs/plans/vpn/03
//! §3.4): the signed list in the server's `Hello` on the session's client-server lane, verified
//! under the key `list_key` trusts, for the workspace its link resumes under, with a
//! serial no lower than the last this device accepted, and not expired. Only then are its
//! entries offered. Pure but for the serial store it is handed.

use citadel_identity::{verify_vpn_list, MlDsa65Pk};
use citadel_internal_service_types::vpn::{
    VpnOfferedServer, VpnRecords, VpnRecordsStated, VpnServerSource,
};
use citadel_sdk::citadel_negotiation::{Hello, SettingId};
use citadel_sdk::vpn::citadel_vpn::{
    accept_list, AdvertisedList, Records, RecordsChoice, RecordsOffer, VpnHelloBody,
};
use std::collections::BTreeMap;

use super::consents::Consents;
use super::store::StoreError;
use crate::kernel::conversations::kv::ConversationKv;

/// The last serial accepted per workspace (hex of its identity digest), on this device.
pub(crate) const SERIALS_KEY: &str = "agent:vpn-list-serials";

pub(crate) type Serials = BTreeMap<String, u64>;

/// Why the server's `Hello` gave this session no servers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum NotAccepted {
    /// The account's pin could not be read. Never "no pin": that would trust the server's word.
    PinUnreadable,
    /// The account pinned a fingerprint, and no challenge has proved its key yet.
    PinUnproved,
    /// The account's name is one an identity registers, and this device holds neither its pin nor
    /// a plain sign-up of it.
    NoPinHere,
    /// This agent was not started to verify the server's certificate.
    UncertifiedServer,
    /// The server names another key than the pinned one, or than the one it named before.
    ServerKeyChanged,
    /// The server sent no key with the list, or named no id at sign-in.
    ServerTooOld,
    /// The link resumes under no server identity, so no workspace to hold the list to.
    NoWorkspace,
    /// The list failed a check; the reason is logged.
    Refused(String),
}

/// The list in `hello`, if it carries one this session accepts under the key `trusted` gives for
/// the key the server sent with it. `Ok(None)`: the server sent none
/// (this account does not hold `UseVpn`, or the server signs no list).
pub(crate) fn check(
    hello: &Hello,
    trusted: impl FnOnce(Option<&[u8]>) -> Result<MlDsa65Pk, NotAccepted>,
    workspace: Option<[u8; 32]>,
    last_serial: Option<u64>,
    now_ms: u64,
) -> Result<Option<AdvertisedList>, NotAccepted> {
    let Some(body) = hello
        .body(SettingId::VPN)
        .and_then(|body| VpnHelloBody::decode(body).ok())
    else {
        return Ok(None);
    };
    let Some(signed) = body.advertised else {
        return Ok(None);
    };
    let pk = trusted(body.server_key.as_deref())?;
    let workspace = workspace.ok_or(NotAccepted::NoWorkspace)?;
    let verified = |bytes: &[u8], sig: &[u8]| verify_vpn_list(&pk, bytes, sig).is_ok();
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

/// What a server keeps of a member, as the page reads it.
pub(crate) fn records(said: Records) -> VpnRecords {
    match said {
        Records::Counts => VpnRecords::Counts,
        Records::Connections { days } => VpnRecords::Connections { days },
    }
}

/// What a server states of records, whoever uses it.
pub(crate) fn states(said: RecordsOffer) -> VpnRecordsStated {
    VpnRecordsStated {
        on: said.on,
        days: said.days,
    }
}

/// The days to agree to before a server that keeps `records` of an account is used.
pub(crate) fn due(records: Records) -> Option<u16> {
    match records {
        Records::Counts => None,
        Records::Connections { days } => Some(days),
    }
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
            records: records(entry.records.outcome(RecordsChoice::ServerSetting)),
            states: states(entry.records),
            records_due: due(entry.records.outcome(RecordsChoice::ServerSetting)),
            online: true,
            agreed: false,
            identity: None,
            new_since_agreed: server.is_some_and(|s| consents.new_since_agreed(s, entry.cid)),
        })
        .collect()
}

/// Whether this device knows the account's server under another id than `workspace`: it accepted
/// lists of another and none of this one, or, before any list, agreed to another.
pub(crate) fn another_server_before(
    serials: &Serials,
    consents: &Consents,
    workspace: &str,
) -> bool {
    match serials.is_empty() {
        true => consents
            .workspace
            .as_ref()
            .is_some_and(|agreed| agreed.server != workspace),
        false => !serials.contains_key(workspace),
    }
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

/// The last serial this device accepted of each workspace, by its id. A record this build cannot
/// read is an error, never read as none: none would accept a replay, or another server.
pub(crate) async fn serials(store: &dyn ConversationKv) -> Result<Serials, StoreError> {
    let Some(bytes) = store.get(SERIALS_KEY).await.map_err(StoreError::Io)? else {
        return Ok(Serials::new());
    };
    serde_json::from_slice(&bytes)
        .map_err(|why| StoreError::Io(format!("{SERIALS_KEY} is unreadable: {why}")))
}

#[cfg(test)]
#[path = "advertised_tests.rs"]
mod tests;
