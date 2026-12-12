//! pq-oauth (`docs/contracts/pq-oauth/`): outside apps signing members in with this workspace
//! account and reading, never writing, a subset of what the member holds, recomputed at every use.
//!
//! - `rules`, `registration`: pure decisions.
//! - `records`: what is stored (I/O in `transaction::oauth_store`).
//! - `facts`: the member's live standing, read for each decision.
//! - `consent`: the pop-up's Describe/Authorize/Deny, only on a connection newer than the attempt.
//! - `members`, `admin`: Connected apps and the registry, over the member's session.
//! - `http`: the app-facing endpoints, as plain facts in and out: `attempt`, `token`, `refresh`,
//!   `resource` (userinfo, revoke, introspect), `discovery`; minting in `issue`.
//! - `seed`: the default app every workspace has.

pub mod admin;
pub mod attempt;
pub mod client_auth;
pub mod consent;
pub mod decide;
pub mod discovery;
pub mod facts;
pub mod http;
pub mod issue;
pub mod members;
pub mod profile_fields;
pub mod records;
pub mod refresh;
pub mod registration;
pub mod resource;
pub mod rules;
pub mod seed;
pub mod token;

use citadel_identity::oauth::{mint_handle, HandleKind, ReasonCode};
use citadel_sdk::prelude::NetworkError;
use citadel_workspace_types::external_apps_protocol::ExternalAppsResponse;
use citadel_workspace_types::WorkspaceProtocolResponse;

/// The facts of the connection a request arrived on, from its ConnectSuccess (contract §2.3). A
/// request reaching the kernel any other way has none, and may not consent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConnectionFacts {
    pub cid: u64,
    /// The connection's generation (`cid_attribution`): unique among the CID's connections.
    pub generation: u64,
    /// Milliseconds since the epoch.
    pub connected_at_ms: u64,
}

/// A closed reason code (contract §8) and a sentence.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    pub reason: ReasonCode,
    pub detail: String,
}

impl Refusal {
    pub fn new(reason: ReasonCode, detail: impl Into<String>) -> Self {
        Self {
            reason,
            detail: detail.into(),
        }
    }

    pub fn answer(self) -> WorkspaceProtocolResponse {
        WorkspaceProtocolResponse::ExternalApps(ExternalAppsResponse::Refused {
            reason: self.reason.as_str().to_string(),
            detail: self.detail,
        })
    }
}

/// A fresh handle of `kind` from the platform CSPRNG (the secure-links pattern).
pub(crate) fn fresh_handle(kind: HandleKind) -> Result<String, NetworkError> {
    let mut bytes = vec![0u8; kind.random_bytes()];
    getrandom::fill(&mut bytes)
        .map_err(|e| NetworkError::msg(format!("No randomness for a pq-oauth handle: {e}")))?;
    mint_handle(kind, &bytes).ok_or_else(|| NetworkError::msg("a handle of the wrong length"))
}

/// Milliseconds since the epoch, from the host's clock (`crate::platform`: `std`'s panics on wasm).
pub fn now_ms() -> Result<u64, NetworkError> {
    crate::platform::SystemTime::now()
        .duration_since(crate::platform::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .map_err(|e| NetworkError::msg(format!("The server clock is before the epoch: {e}")))
}

/// Seconds since the epoch.
pub fn now_s() -> Result<u64, NetworkError> {
    Ok(now_ms()? / 1000)
}

#[cfg(test)]
mod flow_refusal_tests;
#[cfg(test)]
mod flow_tests;
#[cfg(test)]
mod http_support;
#[cfg(test)]
mod registration_tests;
#[cfg(test)]
mod resource_tests;
#[cfg(test)]
mod rules_tests;
#[cfg(test)]
mod test_support;
#[cfg(test)]
mod token_tests;
