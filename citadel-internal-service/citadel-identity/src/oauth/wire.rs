//! The JSON the HTTP endpoints answer and the pop-up posts (contract §2.3-§8), typed once so the
//! kernel that writes them and the library that reads them cannot drift.

use super::grants::Grant;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// The closed reason codes (contract §8).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReasonCode {
    InvalidRequest,
    InvalidGrantId,
    UnknownClient,
    ClientDisabled,
    OriginNotRegistered,
    RedirectNotRegistered,
    UnsupportedChallengeMethod,
    AttemptUnknown,
    AttemptExpired,
    StaleSession,
    UseNotPermitted,
    InvalidGrant,
    InvalidClient,
    InvalidToken,
    AccessDenied,
    InvalidDpopProof,
    RateLimited,
}

impl ReasonCode {
    pub const ALL: [ReasonCode; 17] = [
        Self::InvalidRequest,
        Self::InvalidGrantId,
        Self::UnknownClient,
        Self::ClientDisabled,
        Self::OriginNotRegistered,
        Self::RedirectNotRegistered,
        Self::UnsupportedChallengeMethod,
        Self::AttemptUnknown,
        Self::AttemptExpired,
        Self::StaleSession,
        Self::UseNotPermitted,
        Self::InvalidGrant,
        Self::InvalidClient,
        Self::InvalidToken,
        Self::AccessDenied,
        Self::InvalidDpopProof,
        Self::RateLimited,
    ];

    /// The wire text.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidRequest => "invalid_request",
            Self::InvalidGrantId => "invalid_grant_id",
            Self::UnknownClient => "unknown_client",
            Self::ClientDisabled => "client_disabled",
            Self::OriginNotRegistered => "origin_not_registered",
            Self::RedirectNotRegistered => "redirect_not_registered",
            Self::UnsupportedChallengeMethod => "unsupported_challenge_method",
            Self::AttemptUnknown => "attempt_unknown",
            Self::AttemptExpired => "attempt_expired",
            Self::StaleSession => "stale_session",
            Self::UseNotPermitted => "use_not_permitted",
            Self::InvalidGrant => "invalid_grant",
            Self::InvalidClient => "invalid_client",
            Self::InvalidToken => "invalid_token",
            Self::AccessDenied => "access_denied",
            Self::InvalidDpopProof => "invalid_dpop_proof",
            Self::RateLimited => "rate_limited",
        }
    }

    /// The HTTP status an endpoint answers it with.
    pub fn http_status(self) -> u16 {
        match self {
            Self::InvalidToken | Self::InvalidClient => 401,
            Self::ClientDisabled | Self::AccessDenied | Self::UseNotPermitted => 403,
            Self::RateLimited => 429,
            _ => 400,
        }
    }
}

/// Any endpoint's refusal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ErrorBody {
    pub error: ReasonCode,
    pub error_description: String,
}

/// `POST attempt` (contract §2.2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AttemptResponse {
    pub attempt: String,
    pub expires_in: u64,
}

/// `POST token` (contract §3). `refresh_token` exactly when `renew` is in `grants`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TokenResponse {
    pub token_type: String,
    pub access_token: String,
    pub expires_in: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refresh_token: Option<String>,
    pub id_token: String,
    pub grants: BTreeSet<Grant>,
    pub iss: String,
}

/// The token type every access token is.
pub const TOKEN_TYPE: &str = "Bearer";

/// `GET /.well-known/citadel-oauth` (contract §6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiscoveryDocument {
    pub issuer: String,
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub userinfo_endpoint: String,
    pub revocation_endpoint: String,
    pub introspection_endpoint: String,
    pub grants_supported: Vec<Grant>,
    pub scopes_supported: Vec<Grant>,
    pub response_modes_supported: Vec<String>,
    pub code_challenge_methods_supported: Vec<String>,
    pub id_token_signing_alg_values_supported: Vec<String>,
    pub key_document: String,
}

#[cfg(test)]
#[path = "wire_tests.rs"]
mod tests;
