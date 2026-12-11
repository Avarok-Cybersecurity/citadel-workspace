//! The agent's storage backend, chosen from the CLI and the environment.
//!
//! There is no default. An agent started without a choice used to run on the
//! in-memory backend, which loses accounts and every undelivered message queued
//! for a peer when the process restarts; it now refuses to start instead.

use std::path::PathBuf;

pub const BACKEND_ENV: &str = "INTERNAL_SERVICE_BACKEND";
pub const DATA_DIR_ENV: &str = "INTERNAL_SERVICE_DATA_DIR";
pub const BACKEND_FLAG: &str = "--backend";
pub const DATA_DIR_FLAG: &str = "--data-dir";

/// The resolved backend decision, separated from any filesystem side effect
/// so the precedence/alias/validation logic can be unit-tested in isolation.
#[derive(Debug, PartialEq, Eq)]
pub enum BackendChoice {
    InMemory,
    Filesystem(PathBuf),
}

/// Pure resolution of the backend choice from the env + CLI inputs. Env wins
/// over CLI (so docker operators can flip backends without rebuilding). No
/// I/O happens here — directory creation is the caller's job.
pub fn choose_backend(
    env_kind: Option<&str>,
    env_dir: Option<PathBuf>,
    opts_backend: Option<&str>,
    opts_data_dir: Option<PathBuf>,
) -> Result<BackendChoice, String> {
    let kind = env_kind.or(opts_backend).ok_or_else(|| {
        format!(
            "No storage backend chosen; refusing to start. Pass {BACKEND_FLAG} filesystem \
             {DATA_DIR_FLAG} <dir> (or set {BACKEND_ENV}=filesystem and {DATA_DIR_ENV}=<dir>). \
             'in-memory' is for tests and development only: it loses accounts and undelivered \
             messages on restart."
        )
    })?;
    let data_dir = env_dir.or(opts_data_dir);

    match kind {
        "in-memory" | "inmemory" => Ok(BackendChoice::InMemory),
        "filesystem" | "fs" => data_dir.map(BackendChoice::Filesystem).ok_or_else(|| {
            format!(
                "The filesystem backend needs a data directory; refusing to start. Pass \
                 {DATA_DIR_FLAG} <dir> or set {DATA_DIR_ENV}=<dir>."
            )
        }),
        other => Err(format!(
            "Unknown backend kind {other:?}; expected 'in-memory' or 'filesystem'"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        choose_backend, BackendChoice, BACKEND_ENV, BACKEND_FLAG, DATA_DIR_ENV, DATA_DIR_FLAG,
    };
    use std::path::PathBuf;

    #[test]
    fn no_backend_choice_refuses_to_start() {
        let err = choose_backend(None, None, None, None).unwrap_err();
        assert!(err.contains(BACKEND_FLAG), "names the flag: {err}");
        assert!(err.contains(BACKEND_ENV), "names the env var: {err}");
    }

    #[test]
    fn a_data_dir_alone_is_not_a_backend_choice() {
        let err = choose_backend(None, Some(PathBuf::from("/d")), None, None).unwrap_err();
        assert!(err.contains(BACKEND_ENV), "got: {err}");
    }

    #[test]
    fn filesystem_without_a_data_dir_refuses_to_start() {
        let err = choose_backend(None, None, Some("filesystem"), None).unwrap_err();
        assert!(err.contains(DATA_DIR_FLAG), "names the flag: {err}");
        assert!(err.contains(DATA_DIR_ENV), "names the env var: {err}");
    }

    #[test]
    fn in_memory_is_allowed_when_chosen_explicitly() {
        assert_eq!(
            choose_backend(None, None, Some("in-memory"), None).unwrap(),
            BackendChoice::InMemory
        );
    }

    #[test]
    fn cli_filesystem_with_explicit_data_dir() {
        assert_eq!(
            choose_backend(
                None,
                None,
                Some("filesystem"),
                Some(PathBuf::from("/srv/data"))
            )
            .unwrap(),
            BackendChoice::Filesystem(PathBuf::from("/srv/data"))
        );
    }

    #[test]
    fn env_kind_overrides_cli_kind() {
        // CLI asks for filesystem, env forces in-memory — env wins.
        assert_eq!(
            choose_backend(Some("in-memory"), None, Some("filesystem"), None).unwrap(),
            BackendChoice::InMemory
        );
    }

    #[test]
    fn env_dir_overrides_cli_dir() {
        assert_eq!(
            choose_backend(
                Some("filesystem"),
                Some(PathBuf::from("/env/dir")),
                Some("filesystem"),
                Some(PathBuf::from("/cli/dir")),
            )
            .unwrap(),
            BackendChoice::Filesystem(PathBuf::from("/env/dir"))
        );
    }

    #[test]
    fn accepts_short_aliases() {
        assert_eq!(
            choose_backend(Some("inmemory"), None, None, None).unwrap(),
            BackendChoice::InMemory
        );
        assert_eq!(
            choose_backend(Some("fs"), None, None, Some(PathBuf::from("/d"))).unwrap(),
            BackendChoice::Filesystem(PathBuf::from("/d"))
        );
    }

    #[test]
    fn unknown_kind_is_an_error() {
        let err = choose_backend(Some("sqlite"), None, None, None).unwrap_err();
        assert!(err.contains("Unknown backend kind"), "got: {err}");
    }
}
