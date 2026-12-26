//! The owner's operator key (`docs/plans/operator-dashboard/PLAN.md`): an ML-DSA-65 seed in
//! `<data dir>/operator-key`, written by `scripts/operator/provision-operator-key.sh` and read
//! only here, at start. With it, this agent answers the operator dashboard
//! (kernel/operator.rs): each read is signed here, with a fresh nonce and a one-minute life, and
//! posted to the control plane, whose status and body are all the page is given. Without the
//! file, nothing changes: the kernel answers `NotAvailable`.
//!
//! The control plane is the deployment's own: `https://` and the tenant host suffix without its
//! leading dot (`.work.avarok.net` -> `work.avarok.net`, its `CONTROL_HOST`), so this adds no
//! setting that could disagree with the one the agent already states.

use async_trait::async_trait;
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::{OperatorAnswer, OperatorRead, OperatorReads, TenantHostSuffix};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::OperatorStatsRefusal;
use citadel_sdk::prelude::{BackendType, Ratchet};
use citadel_support_signature::{OperatorAction, OperatorRequest, OperatorSigningKey, NONCE_LEN};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

/// The key file, under a filesystem backend's data directory.
pub const KEY_FILE: &str = "operator-key";
/// How long a signed read is valid: long enough to cross the network, far under the limit.
const LIFETIME_MS: u64 = 60_000;
/// The control plane answers well within this, or the read is reported unreachable.
const TIMEOUT: Duration = Duration::from_secs(30);
/// A snapshot is counts for every workspace; more than this is not one.
const MAX_ANSWER_BYTES: usize = 4 * 1024 * 1024;

/// The path a read is posted to.
pub fn path_of(read: OperatorRead) -> &'static str {
    match read {
        OperatorRead::Snapshot => "/api/operator/snapshot",
        OperatorRead::FetchNew => "/api/operator/fetch",
    }
}

/// The request body for `read`, signed for `audience` at `now_ms` with `nonce`. Pure.
pub fn signed_body(
    key: &OperatorSigningKey,
    audience: &str,
    read: OperatorRead,
    nonce: &[u8; NONCE_LEN],
    now_ms: u64,
) -> String {
    let action = match read {
        OperatorRead::Snapshot => OperatorAction::ReadSnapshot,
        OperatorRead::FetchNew => OperatorAction::FetchLive,
    };
    let request = OperatorRequest::new(audience, action, nonce, now_ms, LIFETIME_MS)
        .expect("a one-minute lifetime is within the limit");
    serde_json::to_string(&key.sign(&request)).expect("a signed request serialises")
}

/// The control plane's host for this deployment: the tenant suffix without its leading dot.
pub fn control_host(tenant_hosts: &TenantHostSuffix) -> &str {
    tenant_hosts
        .as_str()
        .strip_prefix('.')
        .expect("a parsed suffix starts with a dot")
}

/// Refuses a key file that is not a plain file, or that anyone but its owner may read.
fn check_private(path: &Path) -> Result<(), String> {
    let meta = std::fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !meta.file_type().is_file() {
        return Err(format!("{} is not a plain file", path.display()));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o077 != 0 {
            return Err(format!(
                "{} may be read by others; `chmod 600` it, or remove it",
                path.display()
            ));
        }
    }
    Ok(())
}

/// The operator reads for this agent: `None` without a key file (every agent but the owner's),
/// an error for one that is unreadable, malformed or not private, so the agent does not start
/// holding a key it cannot use or should not trust.
pub fn reads_for(
    backend: &BackendType,
    tenant_hosts: &TenantHostSuffix,
) -> Result<Option<Arc<dyn OperatorReads>>, String> {
    let BackendType::Filesystem(dir) = backend else {
        return Ok(None);
    };
    let path = Path::new(dir).join(KEY_FILE);
    if !path
        .try_exists()
        .map_err(|e| format!("{}: {e}", path.display()))?
    {
        return Ok(None);
    }
    check_private(&path)?;
    let seed = release_sign::keyfile::read_seed_file(&path)?;
    let key = OperatorSigningKey::from_seed(&seed);
    let host = control_host(tenant_hosts).to_string();
    let reads = KeyedReads::new(key, host.clone(), crate::agent_tls::control_plane_tls()?)?;
    citadel_logging::info!(target: "citadel", "operator key loaded: this agent answers the operator dashboard for {host}");
    Ok(Some(Arc::new(reads)))
}

/// `service` answering the operator dashboard when `reads` is some.
pub fn applied<T: IOInterface, R: Ratchet>(
    service: CitadelWorkspaceService<T, R>,
    reads: Option<Arc<dyn OperatorReads>>,
) -> CitadelWorkspaceService<T, R> {
    match reads {
        Some(reads) => service.with_operator(reads),
        None => service,
    }
}

struct KeyedReads {
    key: OperatorSigningKey,
    host: String,
    http: reqwest::Client,
}

impl KeyedReads {
    /// Reads signed with `key` and posted to `https://<host>` over `tls`, which for the control
    /// plane is post-quantum only (agent_tls.rs): reqwest brings no TLS provider of its own.
    fn new(
        key: OperatorSigningKey,
        host: String,
        tls: rustls::ClientConfig,
    ) -> Result<Self, String> {
        let http = reqwest::Client::builder()
            .use_preconfigured_tls(tls)
            .timeout(TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .https_only(true)
            .build()
            .map_err(|e| format!("cannot build the operator HTTPS client: {e}"))?;
        Ok(Self { key, host, http })
    }
}

fn now_ms() -> Result<u64, OperatorStatsRefusal> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .map_err(|_| OperatorStatsRefusal::Unreachable)
}

fn unreachable(why: impl std::fmt::Display) -> OperatorStatsRefusal {
    citadel_logging::warn!(target: "citadel", "operator read failed: {why}");
    OperatorStatsRefusal::Unreachable
}

#[async_trait]
impl OperatorReads for KeyedReads {
    async fn read(&self, read: OperatorRead) -> Result<OperatorAnswer, OperatorStatsRefusal> {
        let mut nonce = [0u8; NONCE_LEN];
        getrandom::fill(&mut nonce).map_err(unreachable)?;
        let body = signed_body(&self.key, &self.host, read, &nonce, now_ms()?);
        let url = format!("https://{}{}", self.host, path_of(read));
        let response = self
            .http
            .post(url)
            .header("content-type", "application/json")
            .body(body)
            .send()
            .await
            .map_err(unreachable)?;
        let status = response.status().as_u16();
        let bytes = response.bytes().await.map_err(unreachable)?;
        if bytes.len() > MAX_ANSWER_BYTES {
            return Err(unreachable(format!("the answer is {} bytes", bytes.len())));
        }
        let body = String::from_utf8(bytes.to_vec()).map_err(unreachable)?;
        Ok(OperatorAnswer { status, body })
    }
}

#[cfg(test)]
#[path = "operator_key_tests.rs"]
mod tests;
