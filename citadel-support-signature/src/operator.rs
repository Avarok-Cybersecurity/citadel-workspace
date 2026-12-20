//! The signed request the owner's local agent sends the control plane to read the operator
//! dashboard's figures (`docs/plans/operator-dashboard/PLAN.md`): the hourly snapshot, or a live
//! pull from every tenant's object.
//!
//! The body is a [`SignedOperatorRequest`] (`{ payload, signature }`, as support's), the signed
//! message is `OPERATOR_DOMAIN || payload`, and [`verify_operator`] runs the same checks as
//! support's `verify`: the signature first, then audience, nonce and lifetime. Only the domain and
//! the payload type differ, so neither a support read nor a coupon issue, even under the same key,
//! is ever an operator read, or the reverse.

use crate::verify::{self, Envelope, RequestSigningKey, SignedRequest};
use crate::{Refusal, NONCE_LEN, SEED_LEN};
use serde::{Deserialize, Serialize};

/// What every signed operator message starts with. Distinct from support's `DOMAIN`, from
/// `ADMIN_DOMAIN` and from `citadel_release_signature::DOMAIN`.
pub const OPERATOR_DOMAIN: &[u8] = b"citadel-operator-read-v1\0";

/// What the operator asks for: on the wire a bare snake_case string, nothing else.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OperatorAction {
    /// The figures the cron monitor last wrote to D1.
    ReadSnapshot,
    /// A live pull from every active tenant's object, rate limited by the control plane.
    FetchLive,
}

/// The signed payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperatorRequest {
    /// The control plane's host (`CONTROL_HOST`).
    pub audience: String,
    /// `NONCE_LEN` random bytes in lowercase hex; the control plane serves each one once.
    pub nonce: String,
    /// Unix milliseconds.
    pub expires_at_ms: u64,
    pub action: OperatorAction,
}

/// The request body: the same shape as support's.
pub type SignedOperatorRequest = SignedRequest;

impl Envelope for OperatorRequest {
    fn audience(&self) -> &str {
        &self.audience
    }
    fn nonce(&self) -> &str {
        &self.nonce
    }
    fn expires_at_ms(&self) -> u64 {
        self.expires_at_ms
    }
}

impl OperatorRequest {
    /// A request for `action`, valid from `now_ms` for `lifetime_ms` (at most `MAX_LIFETIME_MS`).
    pub fn new(
        audience: &str,
        action: OperatorAction,
        nonce: &[u8; NONCE_LEN],
        now_ms: u64,
        lifetime_ms: u64,
    ) -> Result<Self, Refusal> {
        Ok(Self {
            audience: audience.to_string(),
            nonce: hex::encode(nonce),
            expires_at_ms: verify::expiry(now_ms, lifetime_ms)?,
            action,
        })
    }
}

/// The bytes signed for an operator `payload`.
pub fn operator_signed_message(payload: &str) -> Vec<u8> {
    verify::message(OPERATOR_DOMAIN, payload)
}

/// The operator signing key: ML-DSA-65 expanded from its 32-byte seed, wiped on drop.
pub struct OperatorSigningKey(RequestSigningKey);

impl OperatorSigningKey {
    pub fn from_seed(seed: &[u8; SEED_LEN]) -> Self {
        Self(RequestSigningKey::from_seed(seed))
    }

    /// The public key as `CITADEL_OPERATOR_MLDSA_PUBLIC_KEY` holds it: 3904 hex characters.
    pub fn public_key_hex(&self) -> String {
        self.0.public_key_hex()
    }

    pub fn sign(&self, request: &OperatorRequest) -> SignedOperatorRequest {
        self.0.seal(OPERATOR_DOMAIN, request)
    }
}

/// The operator request `signed` carries, if it is a valid one for `audience` at `now_ms`. The
/// nonce is the caller's to check for replay. Refusals read best as `refusal.describe("operator")`.
pub fn verify_operator(
    public_key: &str,
    signed: &SignedOperatorRequest,
    audience: &str,
    now_ms: u64,
) -> Result<OperatorRequest, Refusal> {
    verify::open(OPERATOR_DOMAIN, public_key, signed, audience, now_ms)
}

#[cfg(test)]
mod tests;
