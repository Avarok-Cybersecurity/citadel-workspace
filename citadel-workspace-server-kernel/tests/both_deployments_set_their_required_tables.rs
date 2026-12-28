//! The required tables each deployment gives its server (the docker `kernel.toml`, and the lines
//! a tenant's `provisioning.mjs` writes) are ones a server starts with. Both sources are read at
//! test time, so neither can drop a table without this test failing: a server without one refuses
//! to start.
//!
//! Control: delete a table from either source → its test fails.

use citadel_workspace_server_kernel::kernel::ended_pairs::{self, EndedPairsConfig};
use citadel_workspace_server_kernel::kernel::peer_exchanges::{
    PeerExchangesConfig, WITHOUT_THE_TABLE,
};
use citadel_workspace_server_kernel::kernel::peer_resumes::PeerResumesConfig;
use citadel_workspace_server_kernel::kernel::wake_notices::config::{self as wake, WakeConfig};

fn source(path: &str) -> String {
    let path = format!("{}/../{path}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&path).unwrap_or_else(|why| panic!("{path}: {why}"))
}

/// Whether a table's TOML is one a server starts with.
type Starts = fn(&str) -> bool;

/// Each required table's name, and its check.
const TABLES: [(&str, Starts); 2] = [
    ("ended_pairs", |table: &str| {
        toml::from_str::<EndedPairsConfig>(table)
            .is_ok_and(|config| ended_pairs::resolve(Some(&config)).is_ok())
    }),
    ("wake", |table: &str| {
        toml::from_str::<WakeConfig>(table).is_ok_and(|config| wake::resolve(Some(&config)).is_ok())
    }),
];

#[test]
fn the_docker_server_sets_them() {
    let file: toml::Table = toml::from_str(&source("docker/workspace-server/kernel.toml")).unwrap();
    for (name, starts) in TABLES {
        let table = file
            .get(name)
            .unwrap_or_else(|| panic!("kernel.toml sets [{name}]"));
        assert!(starts(&toml::to_string(table).unwrap()), "[{name}]");
    }
}

/// The string literals `provisioning.mjs` pushes after `"[<name>]"`, up to the call's close.
#[test]
fn a_provisioned_tenant_sets_them() {
    let js = source("deploy/tenant-worker/control/provisioning.mjs");
    for (name, starts) in TABLES {
        let header = format!("\"[{name}]\"");
        let start = js
            .find(&header)
            .unwrap_or_else(|| panic!("provisioning writes [{name}]"));
        let block = &js[start + header.len()..];
        let block = &block[..block.find(");").expect("the close of the push")];
        let table: Vec<&str> = block
            .split(',')
            .map(str::trim)
            .filter(|item| item.starts_with('"'))
            .map(|item| item.trim_matches('"'))
            .collect();
        assert!(starts(&table.join("\n")), "[{name}]");
    }
}

/// `[peer_resumes]` is not required, and both state it all the same. The docker server routes only the resumes it vouches for; a provisioned tenant routes every
/// one, until its setting is one it reads while it runs.
#[test]
fn each_deployment_states_which_resumes_it_routes() {
    use citadel_types::proto::HeldResumes;
    let file: toml::Table = toml::from_str(&source("docker/workspace-server/kernel.toml")).unwrap();
    let docker: PeerResumesConfig = file["peer_resumes"].clone().try_into().unwrap();
    assert_eq!(docker.route, HeldResumes::Vouched);
    let js = source("deploy/tenant-worker/control/provisioning.mjs");
    assert!(js.contains(r#"lines.push("[peer_resumes]", 'route = "always"');"#));
}

/// `[peer_exchanges]` is not required either; both state the time a server without it uses.
#[test]
fn each_deployment_states_when_it_ends_an_unanswered_exchange() {
    let stated = WITHOUT_THE_TABLE.refuse_unanswered_after_seconds;
    let file: toml::Table = toml::from_str(&source("docker/workspace-server/kernel.toml")).unwrap();
    let docker: PeerExchangesConfig = file["peer_exchanges"].clone().try_into().unwrap();
    assert_eq!(docker, WITHOUT_THE_TABLE);
    let js = source("deploy/tenant-worker/control/provisioning.mjs");
    let line =
        format!(r#"lines.push("[peer_exchanges]", "refuse_unanswered_after_seconds = {stated}");"#);
    assert!(js.contains(&line));
}
