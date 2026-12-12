//! What an app registration may say (contract §7). Pure: the kernel checks who is registering.
//!
//! Exact origins and exact redirect URIs only, https, no wildcard, no fragment: the allowlist is
//! the only thing standing between a code and an attacker's page.

use crate::kernel::profile_limits::MAX_AVATAR_BASE64_LEN;
use citadel_identity::oauth::{is_exact_origin, origin_of_redirect};
use citadel_identity::{base64url_decode, MlDsa65Pk};
use citadel_workspace_types::external_apps::{ExternalAppDraft, ExternalAppKind, ExternalGrant};
use citadel_workspace_types::structs::Permission;
use std::collections::BTreeSet;

pub const MAX_NAME_BYTES: usize = 64;
pub const MAX_DESCRIPTION_BYTES: usize = 500;
pub const MAX_ENDPOINTS: usize = 16;
pub const MAX_DISABLE_REASON_BYTES: usize = 200;

fn unique_and_bounded(items: &[String], what: &str) -> Result<(), String> {
    if items.len() > MAX_ENDPOINTS {
        return Err(format!("at most {MAX_ENDPOINTS} {what}"));
    }
    let distinct: BTreeSet<&String> = items.iter().collect();
    if distinct.len() != items.len() {
        return Err(format!("a repeated entry in {what}"));
    }
    Ok(())
}

/// Refuses a draft the registry must not hold, saying why.
pub fn check_draft(draft: &ExternalAppDraft) -> Result<(), String> {
    let name = draft.name.trim();
    if name.is_empty() || draft.name.len() > MAX_NAME_BYTES || name != draft.name {
        return Err(format!(
            "a name of 1-{MAX_NAME_BYTES} bytes, no outer spaces"
        ));
    }
    if draft.name.chars().any(char::is_control)
        || draft
            .description
            .chars()
            .any(|c| c.is_control() && c != '\n')
    {
        return Err("control characters in the name or description".into());
    }
    if draft.description.len() > MAX_DESCRIPTION_BYTES {
        return Err(format!(
            "a description of at most {MAX_DESCRIPTION_BYTES} bytes"
        ));
    }
    if origin_of_redirect(&draft.homepage).is_none() && !is_exact_origin(&draft.homepage) {
        return Err("the homepage must be an https URL".into());
    }
    if draft
        .icon_webp_base64
        .as_ref()
        .is_some_and(|icon| icon.len() > MAX_AVATAR_BASE64_LEN)
    {
        return Err(format!(
            "an icon of at most {MAX_AVATAR_BASE64_LEN} bytes of base64"
        ));
    }
    unique_and_bounded(&draft.allowed_origins, "allowed origins")?;
    unique_and_bounded(&draft.redirect_uris, "redirect URIs")?;
    if let Some(bad) = draft.allowed_origins.iter().find(|o| !is_exact_origin(o)) {
        return Err(format!("{bad:?} is not an exact https origin"));
    }
    if let Some(bad) = draft
        .redirect_uris
        .iter()
        .find(|u| origin_of_redirect(u).is_none())
    {
        return Err(format!("{bad:?} is not an exact https redirect URI"));
    }
    if draft.allowed_origins.is_empty() && draft.redirect_uris.is_empty() {
        return Err("at least one allowed origin or redirect URI".into());
    }
    if draft.max_grants.is_empty() {
        return Err("at least one grant".into());
    }
    if draft.max_grants.contains(&ExternalGrant::Renew) && !draft.refresh_allowed {
        return Err("renew needs refresh_allowed".into());
    }
    if let ExternalAppKind::Confidential { ml_dsa65_pk } = &draft.kind {
        let bytes = base64url_decode(ml_dsa65_pk).map_err(|_| "the client key is not base64url")?;
        MlDsa65Pk::from_bytes(&bytes).map_err(|_| "the client key is not an ML-DSA-65 key")?;
    }
    Ok(())
}

/// Every permission an app capped at `grants` could read with: the admin must hold all of them
/// (D3: an admin cannot cap an app above what they hold).
pub fn permissions_behind(grants: &BTreeSet<ExternalGrant>) -> Vec<Permission> {
    let mut all: Vec<Permission> = Vec::new();
    for permission in grants
        .iter()
        .flat_map(|g| citadel_workspace_types::external_apps::grant_requirements(*g).iter())
    {
        if !all.contains(permission) {
            all.push(*permission);
        }
    }
    all
}
