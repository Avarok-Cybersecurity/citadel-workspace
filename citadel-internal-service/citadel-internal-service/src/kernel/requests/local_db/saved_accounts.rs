//! The saved-accounts list, in the shared store.
//!
//! The list holds the fields a page shows before sign-in. The agent gives and stores it with
//! those fields only. It does not write the list itself: the list moves between agents with the
//! page's other values, and a write of the agent's own would pass there for a change a window
//! made (kernel/handover).
//!
//! As it starts, the agent notes which accounts' entries carry a field that is not kept, and
//! when, under a key only it reads. A note never holds a value.

use super::shared_store::SHARED_STORE;
use crate::kernel::apps::settings::AGENT_KEY_PREFIX;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::backend_kv_store::BackendHandler;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

/// The key of the list, in the shared store.
pub(crate) const SAVED_ACCOUNTS_KEY: &str = "citadel_sessions";

/// The entry fields the agent does not keep.
const NOT_KEPT: [&str; 2] = ["password", "serverPassword"];

/// An entry that carried a field the agent does not keep: whose it is, as far as the entry
/// says, and which fields.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Carrier {
    pub cid: Option<u64>,
    pub username: Option<String>,
    pub fields: Vec<&'static str>,
}

/// A list without the fields that are not kept, and the entries that carried one.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Cleaned {
    pub list: Vec<u8>,
    pub carriers: Vec<Carrier>,
}

/// An entry's account number, as pages have written it: tagged, a string, or a number.
fn entry_cid(entry: &Value) -> Option<u64> {
    match &entry["cid"] {
        Value::Object(tagged) => tagged.get("__bigint__")?.as_str()?.parse().ok(),
        Value::String(text) => text.parse().ok(),
        number => number.as_u64(),
    }
}

/// `list` cleaned, when it carries a field that is not kept. `None` when it carries none, and
/// when it is not a list this reads: either way it is left exactly as it is.
pub(crate) fn cleaned(list: &[u8]) -> Option<Cleaned> {
    let mut decoded: Value = serde_json::from_slice(list).ok()?;
    let entries = decoded.get_mut("sessions")?.as_array_mut()?;
    let mut carriers = Vec::new();
    for entry in entries.iter_mut().filter(|entry| entry.is_object()) {
        let (cid, username) = (
            entry_cid(entry),
            entry["username"].as_str().map(String::from),
        );
        let fields: Vec<&'static str> = match entry.as_object_mut() {
            Some(entry) => NOT_KEPT
                .into_iter()
                .filter(|field| entry.remove(*field).is_some())
                .collect(),
            None => Vec::new(),
        };
        if !fields.is_empty() {
            carriers.push(Carrier {
                cid,
                username,
                fields,
            });
        }
    }
    if carriers.is_empty() {
        return None;
    }
    let list = serde_json::to_vec(&decoded).ok()?;
    Some(Cleaned { list, carriers })
}

/// `list` without the fields that are not kept, when it carries one (`cleaned`).
pub(crate) fn without_fields_not_kept(list: &[u8]) -> Option<Vec<u8>> {
    cleaned(list).map(|cleaned| cleaned.list)
}

fn keep(list: &mut Vec<u8>) {
    if let Some(kept) = without_fields_not_kept(list) {
        *list = kept;
    }
}

/// `command` as the agent stores it: a window's write of the list, without the fields that are
/// not kept; any other request as it came.
pub(crate) fn as_stored(mut command: InternalServiceRequest) -> InternalServiceRequest {
    if let InternalServiceRequest::LocalDBSetKV {
        cid: SHARED_STORE,
        key,
        value,
        ..
    } = &mut command
    {
        if key == SAVED_ACCOUNTS_KEY {
            keep(value);
        }
    }
    command
}

/// `response` as a window is given it: the list, read alone or among the store's keys,
/// without the fields that are not kept; any other response as it is.
pub(crate) fn as_served(mut response: InternalServiceResponse) -> InternalServiceResponse {
    match &mut response {
        InternalServiceResponse::LocalDBGetKVSuccess(found)
            if found.cid == SHARED_STORE && found.key == SAVED_ACCOUNTS_KEY =>
        {
            keep(&mut found.value)
        }
        InternalServiceResponse::LocalDBGetAllKVSuccess(listed) if listed.cid == SHARED_STORE => {
            if let Some(list) = listed.map.get_mut(SAVED_ACCOUNTS_KEY) {
                keep(list);
            }
        }
        _ => {}
    }
    response
}

/// A page-values record (kernel/handover/page_values.rs) as it leaves for another agent: its
/// list without the fields that are not kept. `None` when there is nothing to take out. The
/// record keeps its generation, and the stored list is not touched.
pub(crate) fn in_page_values(record: &[u8]) -> Option<Vec<u8>> {
    let mut values: BTreeMap<String, Vec<u8>> = bincode2::deserialize(record).ok()?;
    let kept = without_fields_not_kept(values.get(SAVED_ACCOUNTS_KEY)?)?;
    let _raw = values.insert(SAVED_ACCOUNTS_KEY.to_string(), kept);
    bincode2::serialize(&values).ok()
}

/// Where the note about `cid`'s entry is kept: the agent's own, no window's.
pub(crate) fn note_key(cid: u64) -> String {
    format!("{AGENT_KEY_PREFIX}saved_account_fields_not_kept:{cid}")
}

/// Where the note about entries that name no account held here is kept.
pub(crate) fn unattributed_note_key() -> String {
    format!("{AGENT_KEY_PREFIX}saved_account_fields_not_kept:unattributed")
}

/// The notes for `carriers`, seen at `now_ms`: one per account, by the entry's own number or
/// else the number `held` gives its username; the rest together, by username. Field names and
/// a time, never a value.
pub(crate) fn notes(
    carriers: &[Carrier],
    now_ms: u64,
    held: &HashMap<String, u64>,
) -> Vec<(String, Vec<u8>)> {
    let mut notes = Vec::new();
    let mut unattributed = Vec::new();
    for carrier in carriers {
        let by_name = || carrier.username.as_ref().and_then(|name| held.get(name));
        match carrier.cid.or_else(|| by_name().copied()) {
            Some(cid) => notes.push((
                note_key(cid),
                json!({ "seen_at_ms": now_ms, "fields": carrier.fields }).to_string(),
            )),
            None => unattributed.push(
                json!({ "username": carrier.username, "seen_at_ms": now_ms, "fields": carrier.fields }),
            ),
        }
    }
    if !unattributed.is_empty() {
        notes.push((
            unattributed_note_key(),
            Value::Array(unattributed).to_string(),
        ));
    }
    notes
        .into_iter()
        .map(|(key, note)| (key, note.into_bytes()))
        .collect()
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// As the agent starts, before any window connects: note the accounts whose saved entry
    /// carries a field the agent does not keep. The first note about an account stays.
    pub(crate) async fn note_saved_fields_not_kept(&self) {
        match self.saved_fields_noted().await {
            Ok(0) => {}
            Ok(noted) => {
                log::info!(target: "citadel", "The saved-accounts list carries fields the agent does not keep, for {noted} entries newly noted")
            }
            Err(e) => {
                log::error!(target: "citadel", "The saved-accounts list could not be checked for fields the agent does not keep: {}", e.into_string())
            }
        }
    }

    async fn saved_fields_noted(&self) -> Result<usize, NetworkError> {
        let store = super::generate_remote(self.remote(), SHARED_STORE, None).await?;
        let Some(found) = store
            .get(SAVED_ACCOUNTS_KEY)
            .await?
            .as_deref()
            .and_then(cleaned)
        else {
            return Ok(0);
        };
        let held: HashMap<String, u64> = self
            .remote()
            .account_manager()
            .get_persistence_handler()
            .get_clients_metadata(None)
            .await
            .map_err(|e| NetworkError::msg(e.into_string()))?
            .into_iter()
            .filter(|account| account.is_personal)
            .map(|account| (account.username, account.cid))
            .collect();
        let now_ms = crate::kernel::resume::wall_clock_ms();
        let mut noted = 0;
        for (key, note) in notes(&found.carriers, now_ms, &held) {
            if store.get(&key).await?.is_none() {
                store.set(&key, note).await?;
                noted += 1;
            }
        }
        Ok(noted)
    }
}

#[cfg(test)]
#[path = "saved_accounts_tests.rs"]
mod tests;
