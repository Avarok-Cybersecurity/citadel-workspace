//! The `[ended_pairs]` table each deployment gives its server (the docker `kernel.toml`, and the
//! lines a tenant's `provisioning.mjs` writes) is one a server starts with. Both sources are read
//! at test time, so neither can drop the table without this test failing: a server without it
//! refuses to start.
//!
//! Control: delete the table from either source → its test fails.

use citadel_workspace_server_kernel::kernel::ended_pairs::{resolve, EndedPairsConfig};

fn source(path: &str) -> String {
    let path = format!("{}/../{path}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&path).unwrap_or_else(|why| panic!("{path}: {why}"))
}

fn starts_with(table: &str) {
    let config: EndedPairsConfig = toml::from_str(table).expect("an [ended_pairs] table");
    let _retention = resolve(Some(&config)).expect("a retention a server starts with");
}

#[test]
fn the_docker_server_keeps_them() {
    let file: toml::Table = toml::from_str(&source("docker/workspace-server/kernel.toml")).unwrap();
    let table = file
        .get("ended_pairs")
        .expect("kernel.toml sets [ended_pairs]");
    starts_with(&toml::to_string(table).unwrap());
}

/// The string literals `provisioning.mjs` pushes after `"[ended_pairs]"`, up to the call's close.
#[test]
fn a_provisioned_tenant_keeps_them() {
    let js = source("deploy/tenant-worker/control/provisioning.mjs");
    let start = js
        .find("\"[ended_pairs]\"")
        .expect("provisioning writes [ended_pairs]");
    let block = &js[start + "\"[ended_pairs]\"".len()..];
    let block = &block[..block.find(");").expect("the close of the push")];
    let table: Vec<&str> = block
        .split(',')
        .map(str::trim)
        .filter(|item| item.starts_with('"'))
        .map(|item| item.trim_matches('"'))
        .collect();
    starts_with(&table.join("\n"));
}
