//! Boundary tests for `select_backend_type`. The selection logic is the main reason a
//! deployment ends up on the wrong backend (in-memory in production, filesystem in dev), so each
//! precedence path has its own assertion, and nothing is chosen for the operator: no backend and
//! no data directory is a refusal. The function is pure, so the tests need no kernel or runtime.
use crate::backend_choice::*;
use citadel_sdk::prelude::BackendType;

/// The backend a real deployment must use, and why the shape matters.
///
/// `filesystem` rewrites the whole account file on every write, and for
/// this server that file is the entire store, so one chat message costs a
/// serialisation of every document and every message page. These pin the
/// URL because a wrong one fails at connect time, inside the SDK, with an
/// sqlx error that does not mention this function.
#[test]
fn sqlite_builds_a_creating_url_under_the_data_dir() {
    let bt = select_backend_type(Some("sqlite"), Some("/srv/data"), None, None).unwrap();
    match bt {
        BackendType::SQLDatabase(url, _) => {
            assert_eq!(url, "sqlite:///srv/data/kernel.db?mode=rwc");
        }
        other => panic!("expected SQLDatabase, got {other:?}"),
    }
}

#[test]
fn a_trailing_slash_does_not_double_up() {
    // `WORKSPACE_DATA_DIR=/srv/data/` is an ordinary way to write it, and
    // `sqlite:///srv/data//kernel.db` is not the same file on every
    // platform.
    let bt = select_backend_type(Some("sqlite"), Some("/srv/data/"), None, None).unwrap();
    match bt {
        BackendType::SQLDatabase(url, _) => {
            assert_eq!(url, "sqlite:///srv/data/kernel.db?mode=rwc");
        }
        other => panic!("expected SQLDatabase, got {other:?}"),
    }
}

#[test]
fn an_unknown_backend_names_both_supported_values() {
    // The error is the only place an operator learns sqlite exists.
    let err = select_backend_type(Some("postgres"), None, None, None).unwrap_err();
    let message = format!("{err}");
    assert!(
        message.contains("sqlite"),
        "error must name sqlite: {message}"
    );
    assert!(
        message.contains("filesystem"),
        "error must name filesystem: {message}"
    );
}

#[test]
fn config_filesystem_uses_config_data_dir() {
    let bt = select_backend_type(None, None, Some("filesystem"), Some("/srv/data")).unwrap();
    match bt {
        BackendType::Filesystem(d) => assert_eq!(d, "/srv/data"),
        other => panic!("expected Filesystem, got {other:?}"),
    }
}

#[test]
fn env_backend_overrides_config_backend() {
    let bt = select_backend_type(Some("filesystem"), Some("/data/from-env"), None, None).unwrap();
    match bt {
        BackendType::Filesystem(d) => assert_eq!(d, "/data/from-env"),
        other => panic!("expected Filesystem, got {other:?}"),
    }
}

#[test]
fn env_data_dir_overrides_config_data_dir_independently() {
    // The env-var precedence applies to backend AND data-dir
    // independently — operators should be able to keep
    // backend=filesystem from config but redirect data-dir from
    // env (e.g. switching to a mounted volume without rebuilding
    // the image).
    let bt = select_backend_type(
        None,
        Some("/mnt/persistent"),
        Some("filesystem"),
        Some("/srv/data"),
    )
    .unwrap();
    match bt {
        BackendType::Filesystem(d) => assert_eq!(d, "/mnt/persistent"),
        other => panic!("expected Filesystem, got {other:?}"),
    }
}

#[test]
fn unknown_backend_string_returns_error() {
    let err = select_backend_type(None, None, Some("redis"), None).unwrap_err();
    let msg = format!("{err}");
    assert!(
        msg.contains("Unknown backend type 'redis'"),
        "error message should name the bad value: {msg}"
    );
}

#[test]
fn empty_env_data_dir_falls_through_to_config() {
    // `WORKSPACE_DATA_DIR=""` in `.env` previously short-circuited
    // the `.or()` and produced `BackendType::Filesystem("")`,
    // silently writing data to the container CWD instead of the
    // configured volume. With the empty-string filter the env
    // value is ignored and config wins.
    let bt = select_backend_type(Some("filesystem"), Some(""), None, Some("/srv/data")).unwrap();
    match bt {
        BackendType::Filesystem(d) => assert_eq!(d, "/srv/data"),
        other => panic!("expected Filesystem(/srv/data), got {other:?}"),
    }
}

#[test]
fn empty_env_backend_treated_as_unset() {
    // `WORKSPACE_BACKEND=""` should NOT be reported as an unknown
    // backend; it should fall through to config or default.
    let bt = select_backend_type(Some(""), None, Some("filesystem"), Some("/x")).unwrap();
    match bt {
        BackendType::Filesystem(d) => assert_eq!(d, "/x"),
        other => panic!("expected Filesystem(/x), got {other:?}"),
    }
}

#[test]
fn no_backend_choice_refuses_to_start() {
    let msg = select_backend_type(None, None, None, None)
        .unwrap_err()
        .to_string();
    assert!(msg.contains("refusing to start"), "{msg}");
    for named in [BACKEND_ENV, DATA_DIR_ENV, "sqlite", "in-memory"] {
        assert!(msg.contains(named), "the refusal names {named}: {msg}");
    }
}

#[test]
fn a_data_dir_alone_is_not_a_backend_choice() {
    assert!(select_backend_type(None, Some("/srv/data"), None, None).is_err());
    assert!(select_backend_type(None, None, None, Some("/srv/data")).is_err());
}

#[test]
fn in_memory_is_taken_only_when_chosen() {
    for chosen in ["in-memory", "inmemory"] {
        let bt = select_backend_type(None, Some("/ignored"), Some(chosen), None).unwrap();
        assert!(matches!(bt, BackendType::InMemory), "{chosen}");
    }
}

#[test]
fn a_stored_backend_without_a_data_dir_refuses_to_start() {
    for kind in ["sqlite", "filesystem"] {
        for (env_dir, config_dir) in [(None, None), (Some(""), None), (None, Some(""))] {
            let msg = select_backend_type(Some(kind), env_dir, None, config_dir)
                .unwrap_err()
                .to_string();
            assert!(msg.contains("refusing to start"), "{kind}: {msg}");
            assert!(
                msg.contains(DATA_DIR_ENV),
                "{kind} names the variable: {msg}"
            );
            assert!(
                msg.contains("data_dir"),
                "{kind} names the config key: {msg}"
            );
        }
    }
}
