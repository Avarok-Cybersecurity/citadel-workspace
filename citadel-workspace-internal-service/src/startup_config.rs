//! The settings the agent starts with, each resolved from the environment and the command line:
//! pure, so the precedence and the refusals are tested (startup_config_tests.rs).

use citadel_internal_service::OriginPolicy;
use citadel_sdk::prelude::BackendType;
use std::error::Error;

/// The allowlist specification in force: env over CLI. Empty strings are unset, for the same
/// reason as the backend vars: an unset `.env` entry arrives as Some("").
pub(crate) fn origin_spec<'a>(
    env_spec: Option<&'a str>,
    cli_spec: Option<&'a str>,
) -> Option<&'a str> {
    env_spec
        .filter(|s| !s.is_empty())
        .or(cli_spec.filter(|s| !s.is_empty()))
}

/// Resolve the origin allowlist from env + CLI, or explain what is missing.
///
/// Env wins over CLI, matching `select_backend_type` below, so a docker
/// operator can change it without rebuilding. Pure: no I/O, so the precedence
/// and the fail-fast are testable.
pub(crate) fn resolve_origin_policy(
    env_spec: Option<&str>,
    cli_spec: Option<&str>,
) -> Result<OriginPolicy, Box<dyn Error>> {
    let Some(spec) = origin_spec(env_spec, cli_spec) else {
        return Err("no WebSocket origin allowlist configured. Set \
             INTERNAL_SERVICE_ALLOWED_ORIGINS (or pass --allowed-origins) to the origins \
             your UI is served from, e.g. \"http://localhost:5291\". Pass \"*\" to accept \
             any origin — development only, and it lets any page the user visits drive \
             this agent."
            .into());
    };

    OriginPolicy::parse(spec).map_err(|why| format!("invalid origin allowlist: {why}").into())
}

/// Refuse a `--bind` that is not loopback. The agent holds decrypted P2P plaintext behind an
/// unauthenticated control socket, so it must never listen where another machine can reach it.
/// (WebTransport binds 127.0.0.1 by construction; this covers the TCP bridge.) `behind_proxy` (`--no-tls`) is the container
/// behind a same-origin proxy, whose own loopback the proxy cannot reach; it is never published.
pub(crate) fn require_loopback_bind(
    bind: std::net::SocketAddr,
    behind_proxy: bool,
) -> Result<(), Box<dyn Error>> {
    if bind.ip().is_loopback() || behind_proxy {
        return Ok(());
    }
    Err(format!(
        "--bind {bind} is not a loopback address; refusing to start. The agent must listen on \
         127.0.0.1 (or ::1) only: anything that reaches it can drive the user's sessions."
    )
    .into())
}

/// The flags and variables that choose the backend, named once for the refusals below.
pub(crate) const BACKEND_ENV: &str = "INTERNAL_SERVICE_BACKEND";
pub(crate) const DATA_DIR_ENV: &str = "INTERNAL_SERVICE_DATA_DIR";
pub(crate) const BACKEND_FLAG: &str = "--backend";
pub(crate) const DATA_DIR_FLAG: &str = "--data-dir";

/// An empty value is unset: `std::env::var().ok()` returns `Some("")` for `VAR=""` from `.env`,
/// which would otherwise win the `.or()` and, for the data directory, write to the working
/// directory.
fn set(value: Option<&str>) -> Option<&str> {
    value.filter(|s| !s.is_empty())
}

/// The backend the agent keeps its accounts and undelivered messages in: env over CLI. There is
/// no default: an agent on the in-memory backend loses both when it restarts, so in-memory is
/// taken only when chosen (tests, development), and a filesystem backend needs its directory
/// named. Pure, so the precedence and the refusals are tested.
pub(crate) fn select_backend_type(
    env_backend: Option<&str>,
    env_data_dir: Option<&str>,
    cli_backend: Option<&str>,
    cli_data_dir: Option<&str>,
) -> Result<BackendType, Box<dyn Error>> {
    let kind = set(env_backend).or(set(cli_backend)).ok_or_else(|| {
        format!(
            "No storage backend chosen; refusing to start. Pass {BACKEND_FLAG} filesystem \
             {DATA_DIR_FLAG} <dir> (or set {BACKEND_ENV}=filesystem and {DATA_DIR_ENV}=<dir>). \
             'in-memory' is for tests and development only: it loses accounts and undelivered \
             messages on restart."
        )
    })?;
    let data_dir = set(env_data_dir).or(set(cli_data_dir));

    match kind {
        "in-memory" | "inmemory" => {
            citadel_logging::warn!(target: "citadel", "Using the in-memory backend, as chosen: accounts and undelivered messages are lost on restart");
            Ok(BackendType::InMemory)
        }
        "filesystem" | "fs" => {
            let data_dir = data_dir.ok_or_else(|| {
                format!(
                    "The filesystem backend needs a data directory; refusing to start. Pass \
                     {DATA_DIR_FLAG} <dir> or set {DATA_DIR_ENV}=<dir>."
                )
            })?;
            citadel_logging::info!(target: "citadel", "Using filesystem backend with data directory: {}", data_dir);
            Ok(BackendType::Filesystem(data_dir.to_string()))
        }
        other => Err(format!(
            "Unknown backend type '{other}'; expected 'in-memory' or 'filesystem'"
        )
        .into()),
    }
}

#[cfg(test)]
#[path = "startup_config_tests.rs"]
mod tests;
