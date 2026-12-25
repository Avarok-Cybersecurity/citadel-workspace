//! What the heartbeat and the usage report read from the status socket about pairs: how full the
//! pair pool is, and the bytes relayed per workspace tag, which is what the relay allowance counts.

mod common;

use citadel_wt_edge::status::{load, pair_usage};
use common::pair::{delivered, numbered, path};
use common::{connect, edge, settings, workspace, HOST};

/// The tag `common::pair::mint` writes into every token.
const TAG: &str = "abababababababababababab";

/// The whole number after `"key":` in `json`.
fn number(json: &str, key: &str) -> Option<u64> {
    let at = json.find(&format!("\"{key}\":"))? + key.len() + 3;
    let digits: String = json[at..]
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().ok()
}

#[tokio::test(flavor = "current_thread")]
async fn a_pair_transfer_is_counted_against_its_workspace_tag() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    let before = pair_usage(&shared);
    assert!(
        before.ends_with(",\"tags\":{}}"),
        "nothing relayed yet: {before}"
    );
    let started = number(&before, "started").unwrap();
    assert!(started > 1_700_000_000, "{before}");

    let a = connect(addr, HOST, &path(1, 0)).await.unwrap();
    let b = connect(addr, HOST, &path(1, 1)).await.unwrap();
    delivered(&a, &b, &numbered(1, 1000)).await;
    delivered(&b, &a, &numbered(2, 200)).await;

    let after = pair_usage(&shared);
    assert_eq!(
        number(&after, "started"),
        Some(started),
        "the same run of the edge"
    );
    let relayed = number(&after, TAG).expect("the tag is listed");
    // `delivered` may send more than once until one arrives; every relayed byte counts.
    assert!(relayed >= 1200 && relayed.is_multiple_of(200), "{after}");
}

#[tokio::test(flavor = "current_thread")]
async fn the_load_says_how_full_the_pair_pool_is() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    let _a = connect(addr, HOST, &path(1, 0)).await.unwrap();
    let load = load(&shared);
    assert_eq!(number(&load, "pair_active"), Some(1), "{load}");
    assert_eq!(
        number(&load, "pair_max"),
        Some(4),
        "EDGE_MAX_PAIR_SESSIONS in the test settings"
    );
    assert_eq!(
        number(&load, "active"),
        Some(1),
        "a pair side is a session too: {load}"
    );
}
