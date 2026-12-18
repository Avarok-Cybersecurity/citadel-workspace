//! The in-page agent's start-up configuration: the first message the page sends its
//! worker. Every field is required (PCND); the TypeScript mirror is `InPageAgentConfig`
//! in typescript-client/src/transport/agent-transport.ts.

use citadel_internal_service::{StunServers, TenantHostSuffix};
#[cfg(target_arch = "wasm32")]
use citadel_sdk::prelude::BackendType;
use citadel_sdk::prelude::{CertVerification, DirectPathPolicy};
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentConfig {
    /// Exactly the installed agent's `--stun-servers`: three `host:port` entries.
    pub stun_servers: Vec<String>,
    pub backend: AgentBackend,
    pub server_certificate: ServerCertificate,
    /// How long to wait for another agent over the same store to let it go (a tab being
    /// reloaded) before refusing to start beside it.
    pub store_lock_wait_ms: u32,
    pub role: AgentRole,
    pub webrtc: WebRtc,
    pub direct_path: DirectPathConfig,
    /// Exactly the installed agent's `--tenant-host-suffix`: the domain, with a leading dot,
    /// whose one-label hosts are hosted workspaces (`.work.avarok.net`, `.staging.avarok.net`).
    /// The page states its own deployment's; there is no default.
    pub tenant_host_suffix: String,
}

/// When a direct P2P route is trusted with traffic, and when it is demoted to the relay
/// (Citadel-Protocol `peer::direct_probe`): a route carries nothing until a sealed probe has
/// round-tripped over it, and is demoted once its probes or message acks stop coming back.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DirectPathConfig {
    pub probe_interval_ms: u64,
    pub probe_timeout_ms: u64,
    pub ack_timeout_ms: u64,
}

/// Who holds the agent's WebRTC objects for a direct P2P path. A worker has no
/// `RTCPeerConnection`, so either the page that owns it holds them (the start message then
/// carries the MessagePort they are reached by), or nobody does and every peer stays on the
/// server relay.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WebRtc {
    PageHost,
    None,
}

/// What this worker is for (citadel-internal-service docs/AGENT-HANDOVER.md).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum AgentRole {
    /// The page's agent. Over a browser store it first takes the writer lease for
    /// `lease_ttl_ms`, and is refused while the installed agent's is unexpired.
    Active { lease_ttl_ms: u32 },
    /// The store only, while the installed agent is the writer: it answers the handover
    /// requests and starts no node.
    Standby,
}

/// Where the agent keeps accounts, and its own records beside them. The page chooses: OPFS
/// where it is writable, IndexedDB where it is not (`probeAgentStore` in the TypeScript client),
/// memory for a session nothing should outlive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum AgentBackend {
    InMemory,
    /// The Origin Private File System, under the directory `root`.
    Opfs {
        root: String,
    },
    /// The IndexedDB database named `database`.
    Indexeddb {
        database: String,
    },
}

/// A store's name: one path segment, so two names cannot overlap.
fn store_name(name: &str) -> Result<&str, String> {
    let valid = !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    match valid {
        true => Ok(name),
        false => Err(format!(
            "invalid store name {name:?}: 1-64 of A-Z, a-z, 0-9, '-' and '_'"
        )),
    }
}

/// The resolved store.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AgentStore {
    InMemory,
    Opfs(String),
    IndexedDb(String),
}

impl AgentStore {
    /// The Web Lock that makes the agent over this store the only one in the origin, or `None`
    /// for memory, which no other agent can share.
    pub fn lock_name(&self) -> Option<String> {
        match self {
            Self::InMemory => None,
            Self::Opfs(root) => Some(format!("citadel-agent-store/opfs/{root}")),
            Self::IndexedDb(database) => Some(format!("citadel-agent-store/indexeddb/{database}")),
        }
    }

    /// Whether the agent keeps its sessions across a restart: exactly when its store outlives it.
    pub fn keeps_sessions(&self) -> bool {
        !matches!(self, Self::InMemory)
    }

    #[cfg(target_arch = "wasm32")]
    pub fn backend_type(&self) -> BackendType {
        match self {
            Self::InMemory => BackendType::InMemory,
            Self::Opfs(root) => BackendType::Opfs(root.clone()),
            Self::IndexedDb(database) => BackendType::IndexedDb(database.clone()),
        }
    }
}

/// What the agent demands of a server's certificate. In a browser the browser verifies every
/// `wss://` certificate itself and cannot be told to accept a self-signed one, so
/// `self_signed_accepted` only lets the agent dial plaintext `ws://` (a loopback test server);
/// `required` dials `wss://` only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ServerCertificate {
    Required,
    SelfSignedAccepted,
}

/// A configuration the agent can run with.
#[derive(Debug)]
pub struct ResolvedConfig {
    pub stun_servers: StunServers,
    pub store: AgentStore,
    pub server_certificate: CertVerification,
    pub store_lock_wait_ms: u32,
    pub role: AgentRole,
    pub webrtc: WebRtc,
    pub direct_path: DirectPathPolicy,
    pub tenant_hosts: TenantHostSuffix,
}

impl AgentConfig {
    pub fn resolve(self) -> Result<ResolvedConfig, String> {
        let stun_servers = StunServers::parse(&self.stun_servers.join(","))
            .map_err(|why| format!("invalid stun_servers: {why}"))?;
        let store = match &self.backend {
            AgentBackend::InMemory => AgentStore::InMemory,
            AgentBackend::Opfs { root } => AgentStore::Opfs(store_name(root)?.to_string()),
            AgentBackend::Indexeddb { database } => {
                AgentStore::IndexedDb(store_name(database)?.to_string())
            }
        };
        if self.store_lock_wait_ms == 0 {
            return Err("store_lock_wait_ms must be positive".into());
        }
        match (self.role, &store) {
            (AgentRole::Active { lease_ttl_ms: 0 }, _) => {
                return Err("lease_ttl_ms must be positive".into())
            }
            (AgentRole::Standby, AgentStore::InMemory) => {
                return Err(
                    "a standby keeps a browser store; memory keeps nothing to mirror into".into(),
                )
            }
            _ => {}
        }
        let server_certificate = match self.server_certificate {
            ServerCertificate::Required => CertVerification::Required,
            ServerCertificate::SelfSignedAccepted => CertVerification::SelfSignedAccepted,
        };
        let DirectPathConfig {
            probe_interval_ms,
            probe_timeout_ms,
            ack_timeout_ms,
        } = self.direct_path;
        let direct_path = DirectPathPolicy::new(
            Duration::from_millis(probe_interval_ms),
            Duration::from_millis(probe_timeout_ms),
            Duration::from_millis(ack_timeout_ms),
        )
        .map_err(|why| format!("invalid direct_path: {why}"))?;
        let tenant_hosts = TenantHostSuffix::parse(&self.tenant_host_suffix)
            .map_err(|why| format!("invalid tenant_host_suffix: {why}"))?;
        Ok(ResolvedConfig {
            stun_servers,
            store,
            server_certificate,
            store_lock_wait_ms: self.store_lock_wait_ms,
            role: self.role,
            webrtc: self.webrtc,
            direct_path,
            tenant_hosts,
        })
    }
}

#[cfg(test)]
#[path = "config_tests.rs"]
mod tests;
