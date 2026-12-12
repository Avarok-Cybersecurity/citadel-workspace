//! `GET /.well-known/citadel-oauth` and its alias (contract §6): no JWK, no classical algorithm;
//! the key is the server's own, in `/.well-known/citadel`.

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_identity::oauth::{
    endpoint, DiscoveryDocument, ALL_GRANTS, AUTHORIZE_PATH, CHALLENGE_METHOD, ID_TOKEN_ALG,
    INTROSPECT_PATH, REVOKE_PATH, TOKEN_PATH, USERINFO_PATH,
};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use serde_json::Value;

/// Where the server's key document lives.
const KEY_DOCUMENT_PATH: &str = "/.well-known/citadel";

pub fn discovery_document<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<Value, NetworkError> {
    let identity = kernel
        .server_identity()
        .as_ref()
        .ok_or_else(|| NetworkError::msg("pq-oauth needs this server's identity configured"))?;
    let issuer = &identity.plan().canonical;
    let document = DiscoveryDocument {
        issuer: issuer.as_str().to_string(),
        authorization_endpoint: endpoint(issuer, AUTHORIZE_PATH),
        token_endpoint: endpoint(issuer, TOKEN_PATH),
        userinfo_endpoint: endpoint(issuer, USERINFO_PATH),
        revocation_endpoint: endpoint(issuer, REVOKE_PATH),
        introspection_endpoint: endpoint(issuer, INTROSPECT_PATH),
        grants_supported: ALL_GRANTS.to_vec(),
        scopes_supported: ALL_GRANTS.to_vec(),
        response_modes_supported: vec!["web_message".into(), "query".into()],
        code_challenge_methods_supported: vec![CHALLENGE_METHOD.into()],
        id_token_signing_alg_values_supported: vec![ID_TOKEN_ALG.into()],
        key_document: endpoint(issuer, KEY_DOCUMENT_PATH),
    };
    serde_json::to_value(document).map_err(|e| NetworkError::msg(e.to_string()))
}
