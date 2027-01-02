//! Which storage backend the native server keeps the workspace in.

use citadel_logging::info;
use citadel_sdk::prelude::{BackendType, NetworkError};

/// The variables that choose the backend, named once for the refusals below.
pub(crate) const BACKEND_ENV: &str = "WORKSPACE_BACKEND";
pub(crate) const DATA_DIR_ENV: &str = "WORKSPACE_DATA_DIR";

/// An empty value is unset: `std::env::var().ok()` returns `Some("")` for a defined-but-empty
/// variable, and TOML can carry `data_dir = ""`; either would otherwise win the `.or()` and, for
/// the data directory, write to the container's working directory.
fn set(value: Option<&str>) -> Option<&str> {
    value.filter(|s| !s.is_empty())
}

/// The server's data directory: env over kernel.toml, `None` where neither names one.
pub(crate) fn data_dir<'a>(env: Option<&'a str>, config: Option<&'a str>) -> Option<&'a str> {
    set(env).or(set(config))
}

/// The backend the server keeps every workspace, account and message in: env
/// (`WORKSPACE_BACKEND` / `WORKSPACE_DATA_DIR`) over kernel.toml (`backend` / `data_dir`), each
/// independently. There is no default: a server on the in-memory backend loses everything when
/// it restarts, so in-memory is taken only when chosen, and a stored backend needs its directory
/// named. Env wins so one baked-in kernel.toml serves the dev stack (filesystem on a tmpfs) and
/// production (sqlite on a volume) alike.
///
/// Pure apart from `info!` logging, so every combination is unit-tested.
pub fn select_backend_type(
    env_backend: Option<&str>,
    env_data_dir: Option<&str>,
    config_backend: Option<&str>,
    config_data_dir: Option<&str>,
) -> Result<BackendType, NetworkError> {
    let kind = set(env_backend).or(set(config_backend)).ok_or_else(|| {
        NetworkError::msg(format!(
            "No storage backend chosen; refusing to start. Set {BACKEND_ENV}=sqlite and \
             {DATA_DIR_ENV}=<dir> (or `backend` and `data_dir` in kernel.toml). 'in-memory' is \
             for tests and development only: it loses every workspace, account and message on \
             restart."
        ))
    })?;
    let data_dir = || {
        data_dir(env_data_dir, config_data_dir).ok_or_else(|| {
            NetworkError::msg(format!(
                "The {kind} backend needs a data directory; refusing to start. Set \
                 {DATA_DIR_ENV}=<dir> or `data_dir` in kernel.toml."
            ))
        })
    };
    match kind {
        "in-memory" | "inmemory" => {
            info!(target: "citadel", "Using the in-memory backend, as chosen: nothing persists across restarts");
            Ok(BackendType::InMemory)
        }
        "filesystem" => {
            let data_dir = data_dir()?.to_string();
            info!(target: "citadel", "Using filesystem backend with data directory: {}", data_dir);
            Ok(BackendType::Filesystem(data_dir))
        }
        // SQLite, for any deployment that will hold real data.
        //
        // `filesystem` is the SDK's FileIOBackend, and its `set` path rewrites
        // the WHOLE account file: `store_byte_map_value` -> `save_cnac_by_cid`
        // -> `generate_proper_bytes()` + `fs::write` of everything. For this
        // server that file IS the entire store -- every document body, every
        // user, every message page. So one chat message costs one to three
        // serialisations of the whole database; editing an old message rewrites
        // every page, which is forty-one whole-database writes in a
        // ten-thousand-message room; a new user's first connect costs six.
        //
        // The SQL backend does a per-row SELECT/INSERT on a `bytemap` table
        // instead, so a write costs the size of the value.
        //
        // The kernel's own tests never saw this: they run on `test_storage`,
        // which bypasses the SDK.
        "sqlite" => {
            // `mode=rwc` creates the file if it is not there, which is what a
            // first boot needs; without it sqlx fails on a fresh volume.
            let url = format!(
                "sqlite://{}/kernel.db?mode=rwc",
                data_dir()?.trim_end_matches('/')
            );
            info!(target: "citadel", "Using SQLite backend at {}", url);
            // `BackendType::sql` rather than naming SqlConnectionOptions: the
            // options type is not re-exported through the SDK prelude, and the
            // constructor supplies its default.
            Ok(BackendType::sql(url))
        }
        other => Err(NetworkError::msg(format!(
            "Unknown backend type '{other}'. Supported: 'sqlite', 'filesystem', 'in-memory'.\n\
             'filesystem' rewrites the entire database on every write and is for development only."
        ))),
    }
}
