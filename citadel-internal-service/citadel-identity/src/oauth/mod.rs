//! pq-oauth (`docs/contracts/pq-oauth/`): every format an outside app, the pop-up's server and
//! the workspace kernel exchange, defined once. Pure, like the rest of the crate: randomness,
//! clocks and storage are the caller's.
//!
//! - `grants`: the closed grant enum and its wire ids.
//! - `pkce`: SHA3-256 PKCE.
//! - `handles`: opaque `cw?_` handles and the digest they are stored under.
//! - `authorize`: the pop-up link, built by the app and parsed by the kernel.
//! - `id_token`: the ML-DSA-65 JWS the workspace key signs.
//! - `proofs`: PQ-DPoP proofs and confidential-client assertions, over app-held keys.
//! - `subject`: the pairwise `sub`.
//! - `wire`, `wire_resource`: the endpoints' JSON and the pop-up's messages, and the reason codes.

mod authorize;
mod form;
mod grants;
mod handles;
mod id_token;
mod issuer;
mod pkce;
mod proofs;
mod subject;
mod wire;
mod wire_resource;

pub use authorize::{
    is_exact_origin, origin_of_redirect, AuthorizeError, AuthorizeRequest, ReturnTarget,
};
pub use form::{form_decode, form_encode, FormError};
pub use grants::{parse_grant_list, Grant, GrantError, ALL_GRANTS};
pub use handles::{handle_digest, mint_handle, HandleKind, HANDLE_RANDOM_BYTES};
pub use id_token::{
    verify_id_token, IdClaims, IdTokenError, IdTokenExpect, ID_TOKEN_TYP, MAX_ID_TOKEN_BYTES,
};
pub use issuer::issuer_document;
pub use pkce::{challenge_matches, check_challenge_shape, code_challenge, PkceError, VERIFIER_LEN};
pub use proofs::{
    assertion_message, dpop_message, open_proof, verify_client_assertion, verify_dpop_proof,
    AppKey, OpenedProof, ProofError, CLIENT_ASSERTION_DOMAIN, CLIENT_KEY_LABEL, DPOP_DOMAIN,
    DPOP_KEY_LABEL, JTI_LEN,
};
pub use subject::{SUBJECT_DOMAIN, SUBJECT_KEY_LABEL};
pub use wire::{
    AttemptResponse, DiscoveryDocument, ErrorBody, ReasonCode, TokenResponse, TOKEN_TYPE,
};
pub use wire_resource::{
    False, IntrospectResponse, MemberInfo, NodeInfo, PopupMessage, True, UserinfoResponse,
    WorkspaceInfo, POPUP_ACK, POPUP_HELLO, POPUP_RESULT,
};

/// An attempt lives as long as a code (contract §2.2).
pub const ATTEMPT_TTL_S: u64 = CODE_TTL_S;
pub const CODE_TTL_S: u64 = 60;
pub const CONSENT_TTL_S: u64 = 300;
pub const ID_TTL_S: u64 = 600;
pub const ACCESS_TTL_S: u64 = 600;
pub const REFRESH_IDLE_S: u64 = 30 * 24 * 3600;
pub const REFRESH_MAX_S: u64 = 90 * 24 * 3600;
pub const DPOP_SKEW_S: u64 = 60;
pub const MAX_CODE_FAILURES: u32 = 5;

/// The only `code_challenge_method`.
pub const CHALLENGE_METHOD: &str = "SHA3-256";
/// The only ID-token algorithm.
pub const ID_TOKEN_ALG: &str = "ML-DSA-65";

/// The paths on the workspace host (contract §1).
pub const AUTHORIZE_PATH: &str = "/.citadel/authorize";
pub const ATTEMPT_PATH: &str = "/.citadel/oauth/attempt";
pub const TOKEN_PATH: &str = "/.citadel/oauth/token";
pub const USERINFO_PATH: &str = "/.citadel/oauth/userinfo";
pub const REVOKE_PATH: &str = "/.citadel/oauth/revoke";
pub const INTROSPECT_PATH: &str = "/.citadel/oauth/introspect";
pub const DISCOVERY_PATH: &str = "/.well-known/citadel-oauth";
pub const DISCOVERY_ALIAS_PATH: &str = "/.well-known/openid-configuration";

/// `https://<issuer><path>`: the one way an endpoint URL is spelled, so the `htu` an app signs
/// and the one the kernel checks are the same string.
pub fn endpoint(issuer: &crate::CanonicalDomain, path: &str) -> String {
    format!("https://{}{path}", issuer.as_str())
}
