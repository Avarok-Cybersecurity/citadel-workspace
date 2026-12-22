//! A recipient's `WakePrefs` (owner decision W7): the default every member starts with, and what
//! a member may store.

use crate::kernel::secure_links::rules::validate_name;
use citadel_workspace_types::wake_notices::{WakeFrom, WakePrefs, MAX_WAKE_PREF_SENDERS};

/// What a member who never set their rule has: anyone in the workspace may wake them, and nobody
/// is muted (owner decision W7, 2026-12-22). Named for the decision, so nothing else reaches for it.
pub fn owner_default_w7() -> WakePrefs {
    WakePrefs {
        wake_from: WakeFrom::Workspace,
        muted: Vec::new(),
        allowed: Vec::new(),
    }
}

/// Whether `prefs` may be stored: each list at most `MAX_WAKE_PREF_SENDERS` well-formed names.
pub fn validate(prefs: &WakePrefs) -> Result<(), String> {
    for (list, name) in [(&prefs.muted, "muted"), (&prefs.allowed, "allowed")] {
        if list.len() > MAX_WAKE_PREF_SENDERS {
            return Err(format!(
                "At most {MAX_WAKE_PREF_SENDERS} {name} senders; this has {}",
                list.len()
            ));
        }
        list.iter().try_for_each(|sender| validate_name(sender))?;
    }
    Ok(())
}
