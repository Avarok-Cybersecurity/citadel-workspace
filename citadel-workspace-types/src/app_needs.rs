//! The grants an app's manifest asks for. An app runs for someone only if they are allowed all it
//! requires, its identity included; what it marks optional works where it is allowed.
//!
//! What every install holds without asking (`Capability::INTRINSIC`) is required of every app.
//! Routes and topics name things inside the app's own space, so they are no part of a grant.

use crate::app_grant::{AppGrant, GrantFault};
use crate::apps::{takes_hosts, Capability};
use crate::apps_manifest::{AppManifest, CapabilityRequest};
use crate::apps_manifest_session::takes_servers;
use citadel_app_net_policy::{AllowedHost, DEFAULT_PORTS};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use ts_rs::TS;

/// What an app asks to be allowed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AppNeeds {
    pub app_id: String,
    /// Its identity and everything it cannot run without.
    pub required: BTreeSet<AppGrant>,
    /// What it asks for and can do without.
    pub optional: BTreeSet<AppGrant>,
}

impl AppNeeds {
    pub fn all(&self) -> impl Iterator<Item = &AppGrant> {
        self.required.iter().chain(self.optional.iter())
    }

    /// Everything `other`, another release of the app, asks for too.
    pub fn include(&mut self, other: AppNeeds) {
        self.required.extend(other.required);
        self.optional.extend(other.optional);
        let required = &self.required;
        self.optional.retain(|grant| !required.contains(grant));
    }
}

/// The grants a manifest's entry `listed` under `cap` stands for, every one of which it takes. A
/// host listed without a port is reached on each of `DEFAULT_PORTS`, so it is a grant for each.
pub fn grants_of_entry(cap: Capability, listed: &str) -> Result<Vec<AppGrant>, GrantFault> {
    if !takes_hosts(cap) {
        return Ok(vec![AppGrant::parameter(cap, listed)?]);
    }
    let entry = AllowedHost::parse(listed).map_err(|_| GrantFault::Parameter(cap))?;
    let ports = entry.port.map_or(DEFAULT_PORTS.to_vec(), |port| vec![port]);
    ports
        .into_iter()
        .map(|port| AppGrant::parameter(cap, &format!("{}:{port}", entry.host)))
        .collect()
}

/// The grants one capability request asks for. An app calling internal HTTP may always call its
/// own copies, so its own id is among the targets it asks for.
fn grants_of(app_id: &str, request: &CapabilityRequest) -> Result<Vec<AppGrant>, GrantFault> {
    let cap = request.cap;
    let own = [app_id.to_string()];
    let listed: Vec<&String> = if takes_hosts(cap) {
        request.hosts.iter().flatten().collect()
    } else if takes_servers(cap) {
        request.servers.iter().flatten().collect()
    } else if cap == Capability::IhttpCall {
        own.iter().chain(request.targets.iter().flatten()).collect()
    } else {
        return Ok(vec![AppGrant::permission(cap)]);
    };
    let mut grants = Vec::new();
    for entry in listed {
        grants.extend(grants_of_entry(cap, entry)?);
    }
    Ok(grants)
}

/// What `manifest` asks for.
pub fn needs_of(manifest: &AppManifest) -> Result<AppNeeds, GrantFault> {
    let mut needs = AppNeeds {
        app_id: manifest.id.clone(),
        required: Capability::INTRINSIC.map(AppGrant::permission).into(),
        optional: BTreeSet::new(),
    };
    needs.required.insert(AppGrant::app(&manifest.id)?);
    for request in &manifest.capabilities {
        let grants = grants_of(&manifest.id, request)?;
        if request.optional && !request.cap.is_intrinsic() {
            needs.optional.extend(grants);
        } else {
            needs.required.extend(grants);
        }
    }
    Ok(needs)
}
