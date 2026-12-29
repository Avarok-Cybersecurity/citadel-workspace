//! The start-up files the VPN's test networks give their agents (citadel-workspace-internal-service
//! tests/netns/nodes.sh, for the full tunnel and the member's journey), read by the agent's own
//! parser. A setting the agent refuses is found here, before a hosted machine builds everything
//! and its first agent ends at once.
#![cfg(all(feature = "vpn", unix))]

use citadel_internal_service::vpn_startup::{parse, Role, Startup};
use std::process::Command;

const NODES: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../citadel-workspace-internal-service/tests/netns/nodes.sh"
);

/// nodes.sh with the network, the agents, the file owners and this machine's own tools taken away:
/// it only writes.
const WRITES_ONLY: &str = r#"set -eu
v4() { echo 203.0.113.1; }
chown() { :; }
SERVER_NAME=server.citadel.test AGENT_UID=65534 WORK="$2"
. "$1"
on() { :; }
command() { echo /usr/sbin/nft; }
start_agent() { :; }
eval "$3"
"#;

/// What `call` has nodes.sh write for `host`, parsed.
fn written_by(call: &str, host: &str) -> Startup {
    let work = tempfile::tempdir().unwrap();
    let ran = Command::new("bash")
        .args(["-c", WRITES_ONLY, "nodes", NODES])
        .arg(work.path())
        .arg(call)
        .output()
        .expect("bash runs");
    let said = String::from_utf8_lossy(&ran.stderr);
    assert!(ran.status.success(), "`{call}`: {said}");
    let file = work.path().join(format!("agent-{host}/startup.toml"));
    let text = std::fs::read_to_string(file).unwrap();
    parse(&text).unwrap_or_else(|e| panic!("`{call}`: {e}\n{text}"))
}

#[test]
fn the_exits_files_parse() {
    for audience in ["accepts_its_workspace", r#"accepts '"vpn-e2e-client"'"#] {
        let file = written_by(&format!(r#"start_exit "$({audience})""#), "X");
        assert!(matches!(file.role, Role::Exit(_)), "{audience}");
    }
}

#[test]
fn the_clients_files_parse() {
    for (call, host) in [
        (r#"start_client A '["all"]' vpn-e2e-exit"#, "A"),
        (
            r#"start_client P '["203.0.113.1/32"]' vpn-e2e-client vpn-e2e-peer"#,
            "P",
        ),
    ] {
        for included in [false, true] {
            let chosen = format!("INCLUDE_CITADEL={included}; {call}");
            let Role::Client(client) = written_by(&chosen, host).role else {
                panic!("`{chosen}` is no client's")
            };
            assert_eq!(client.include_citadel, included);
        }
        let Role::Client(client) = written_by(call, host).role else {
            panic!("`{call}` is no client's")
        };
        assert!(!client.include_citadel, "unless a run chooses it");
    }
}
