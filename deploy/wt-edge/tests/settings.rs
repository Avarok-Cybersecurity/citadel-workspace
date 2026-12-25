//! Every setting is explicit: a missing or malformed one refuses to start (no defaults).

mod common;

use citadel_wt_edge::settings::Settings;
use common::{scratch, vars_in};

#[test]
fn the_test_settings_start() {
    let vars = vars_in(&scratch(), 1, &[]);
    assert!(Settings::from_vars(|n| vars.get(n).cloned()).is_ok());
}

#[test]
fn each_missing_setting_refuses_to_start_and_names_itself() {
    let all = vars_in(&scratch(), 1, &[]);
    for name in all.keys() {
        let mut vars = all.clone();
        vars.remove(name);
        let err = Settings::from_vars(|n| vars.get(n).cloned())
            .err()
            .unwrap_or_else(|| panic!("started without {name}"));
        assert!(err.contains(name.as_str()), "{name}: {err}");
    }
}

#[test]
fn a_short_secret_or_a_bad_id_refuses_to_start() {
    let dir = scratch();
    let vars = vars_in(&dir, 1, &[]);
    std::fs::write(dir.join("secret"), "abc123").unwrap();
    assert!(Settings::from_vars(|n| vars.get(n).cloned())
        .unwrap_err()
        .contains("EDGE_SECRET_FILE"));
    let dir = scratch();
    for id in ["Turn1", "turn-1", "turn1.example"] {
        let vars = vars_in(&dir, 1, &[("EDGE_ID", id)]);
        assert!(
            Settings::from_vars(|n| vars.get(n).cloned()).is_err(),
            "{id}"
        );
    }
}

#[test]
fn a_send_buffer_smaller_than_one_datagram_refuses_to_start() {
    let dir = scratch();
    let vars = vars_in(&dir, 1, &[("EDGE_DATAGRAM_SEND_BUFFER_BYTES", "1199")]);
    assert!(Settings::from_vars(|n| vars.get(n).cloned())
        .unwrap_err()
        .contains("EDGE_DATAGRAM_SEND_BUFFER_BYTES"));
    let vars = vars_in(&dir, 1, &[("EDGE_DATAGRAM_SEND_BUFFER_BYTES", "1200")]);
    assert!(Settings::from_vars(|n| vars.get(n).cloned()).is_ok());
}

#[test]
fn pairs_may_not_take_every_session() {
    let dir = scratch();
    for max in ["8", "9"] {
        let vars = vars_in(&dir, 1, &[("EDGE_MAX_PAIR_SESSIONS", max)]);
        assert!(Settings::from_vars(|n| vars.get(n).cloned())
            .unwrap_err()
            .contains("EDGE_MAX_PAIR_SESSIONS"));
    }
    let vars = vars_in(&dir, 1, &[("EDGE_MAX_PAIR_SESSIONS", "7")]);
    assert_eq!(
        Settings::from_vars(|n| vars.get(n).cloned())
            .unwrap()
            .limits
            .max_pair_sessions,
        7
    );
}

#[test]
fn a_previous_secret_is_read_when_named_and_checked_like_the_current_one() {
    let dir = scratch();
    let vars = vars_in(&dir, 1, &[]);
    let read = |vars: &std::collections::HashMap<String, String>| {
        Settings::from_vars(|n| vars.get(n).cloned())
    };
    assert_eq!(
        read(&vars).unwrap().previous_edge_secret,
        None,
        "absent: no rotation"
    );

    let file = dir.join("secret.previous").to_string_lossy().into_owned();
    let named = vars_in(&dir, 1, &[("EDGE_PREVIOUS_SECRET_FILE", &file)]);
    assert!(
        read(&named)
            .unwrap_err()
            .contains("EDGE_PREVIOUS_SECRET_FILE"),
        "named but missing"
    );
    std::fs::write(&file, "abc123").unwrap();
    assert!(
        read(&named)
            .unwrap_err()
            .contains("EDGE_PREVIOUS_SECRET_FILE"),
        "too short"
    );
    let previous = "f".repeat(64);
    std::fs::write(&file, format!("{previous}\n")).unwrap();
    assert_eq!(
        read(&named).unwrap().previous_edge_secret.as_deref(),
        Some(previous.as_str())
    );
}
