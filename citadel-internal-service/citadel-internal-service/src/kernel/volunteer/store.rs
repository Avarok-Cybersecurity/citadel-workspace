//! An account's Volunteer Mode choice, in its own LocalDB bucket under the agent's reserved key,
//! which no window may read or write raw (requests/local_db). An account that never chose has
//! [`VolunteerSettings::UNCHOSEN`]: not volunteering.

use citadel_internal_service_types::VolunteerSettings;

use crate::kernel::apps::settings::AGENT_KEY_PREFIX;
use crate::kernel::conversations::kv::ConversationKv;

pub(crate) const VOLUNTEER_KEY: &str = "agent:volunteer";
const _: () = assert!(VOLUNTEER_KEY.len() > AGENT_KEY_PREFIX.len());

/// The account's choice. A stored value this build cannot read is an error, never a silent
/// default: it could turn volunteering on or consent off without the member knowing.
pub(crate) async fn load(store: &dyn ConversationKv) -> Result<VolunteerSettings, String> {
    match store.get(VOLUNTEER_KEY).await? {
        None => Ok(VolunteerSettings::UNCHOSEN),
        Some(bytes) => serde_json::from_slice(&bytes)
            .map_err(|why| format!("{VOLUNTEER_KEY} is unreadable: {why}")),
    }
}

pub(crate) async fn save(
    store: &dyn ConversationKv,
    settings: VolunteerSettings,
) -> Result<(), String> {
    let bytes = serde_json::to_vec(&settings).map_err(|why| why.to_string())?;
    store.set(VOLUNTEER_KEY, bytes).await
}

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;
