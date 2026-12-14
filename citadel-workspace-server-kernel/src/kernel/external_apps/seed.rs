//! The default app every workspace has (D3; contract §7): pq-oauth itself, from
//! `citadel-workspace-types/src/external_apps_default.json`, the one statement of it.
//!
//! Seeded once, at boot. After that it is an ordinary registration: an administrator may narrow,
//! disable or delete it, and a later boot does not bring it back.

use super::registration::check_draft;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::oauth_store::OAUTH_LOCK;
use citadel_identity::oauth::HandleKind;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps::{
    ExternalAppDraft, ExternalAppRegistration, ExternalAppStatus,
};
use serde::Deserialize;

const DEFAULT_APP_JSON: &str =
    include_str!("../../../../citadel-workspace-types/src/external_apps_default.json");

/// Who the registry names as the default app's registrant.
pub const SYSTEM_REGISTRANT: &str = "system";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DefaultApp {
    client_id: String,
    draft: ExternalAppDraft,
}

fn default_app() -> Result<DefaultApp, NetworkError> {
    let app: DefaultApp = serde_json::from_str(DEFAULT_APP_JSON)
        .map_err(|e| NetworkError::msg(format!("external_apps_default.json: {e}")))?;
    if !HandleKind::ClientId.matches(&app.client_id) {
        return Err(NetworkError::msg(
            "external_apps_default.json: a malformed client_id",
        ));
    }
    Ok(app)
}

/// The default app's draft, as shipped.
pub fn default_app_draft() -> Result<ExternalAppDraft, NetworkError> {
    Ok(default_app()?.draft)
}

/// The default app's client id, as shipped.
pub fn default_client_id() -> Result<String, NetworkError> {
    Ok(default_app()?.client_id)
}

impl<R: Ratchet + Send + Sync + 'static> AsyncWorkspaceServerKernel<R> {
    pub(crate) async fn seed_default_external_app(&self, now_s: u64) -> Result<(), NetworkError> {
        let backend = &self.domain_operations.backend_tx_manager;
        let _guard = OAUTH_LOCK.lock().await;
        if backend.oauth_default_seeded().await? {
            return Ok(());
        }
        let DefaultApp { client_id, draft } = default_app()?;
        check_draft(&draft).map_err(|e| NetworkError::msg(format!("the default app: {e}")))?;
        let mut registry = backend.oauth_registry().await?;
        if !registry.contains_key(&client_id) {
            log::info!(target: "citadel", "Registering the default external app {client_id}");
            registry.insert(
                client_id.clone(),
                ExternalAppRegistration {
                    client_id,
                    draft,
                    status: ExternalAppStatus::Active,
                    created_by: SYSTEM_REGISTRANT.to_string(),
                    created_at_s: now_s,
                    updated_by: SYSTEM_REGISTRANT.to_string(),
                    updated_at_s: now_s,
                },
            );
            backend.save_oauth_registry(&registry).await?;
        }
        backend.mark_oauth_default_seeded().await
    }
}
