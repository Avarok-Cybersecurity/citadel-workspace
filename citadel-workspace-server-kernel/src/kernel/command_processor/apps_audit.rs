//! An entry of the apps audit log, as every handler writes it.

use citadel_workspace_types::apps_responses::{AppsAuditEntry, AppsAuditEvent};

/// An audit entry by `actor` about `app_id` at `now`.
pub(super) fn audit_entry(
    now: u64,
    actor: &str,
    app_id: &str,
    install_id: Option<&str>,
    event: AppsAuditEvent,
) -> AppsAuditEntry {
    AppsAuditEntry {
        at_ms: now,
        actor: actor.to_string(),
        app_id: app_id.to_string(),
        install_id: install_id.map(str::to_string),
        event,
    }
}
