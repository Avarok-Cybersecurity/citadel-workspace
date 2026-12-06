//! Every node this repository builds keeps its links managed: a session whose link drops is
//! held and reattached over a new path instead of ended. One source on Legacy would leave its
//! users on the old behaviour without anything saying so, so this scans the builders' sources.
//! Each takes the SDK's production mode (`LinkManagerMode::production`). The agent's own sources
//! are held to the same by the agent's `link_mode_guard_tests`.

use std::path::{Path, PathBuf};

/// Every non-test Rust source under `dir`, recursively.
fn sources(dir: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap_or_else(|e| panic!("{}: {e}", dir.display())) {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        if name.contains("test") || name == "target" || name == "node_modules" {
            continue;
        }
        if path.is_dir() {
            sources(&path, found);
        } else if name.ends_with(".rs") {
            found.push(path);
        }
    }
}

/// Control: put `.with_link_manager(LinkManagerMode::Legacy)` back in this crate's
/// `run_hosted_server` builder and this fails, naming src/lib.rs.
#[test]
fn no_node_this_repository_builds_keeps_legacy_links() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let mut files = Vec::new();
    for dir in [
        "citadel-workspace-server-kernel/src",
        "citadel-workspace-internal-service/src",
        "deploy/tenant-worker/server-wasm/src",
        "deploy/tenant-worker/proof-client/src",
        "deploy/tenant-worker/storage-compat/src",
    ] {
        sources(&root.join(dir), &mut files);
    }
    for builder in [
        "citadel-workspace-server-kernel/src/lib.rs",
        "citadel-workspace-internal-service/src/run.rs",
        "deploy/tenant-worker/proof-client/src/session.rs",
    ] {
        assert!(
            files.iter().any(|f| f.ends_with(builder)),
            "the scan must reach {builder}"
        );
    }
    let legacy: Vec<_> = files
        .iter()
        .filter(|f| {
            std::fs::read_to_string(f)
                .unwrap()
                .contains("LinkManagerMode::Legacy")
        })
        .collect();
    assert!(
        legacy.is_empty(),
        "these build nodes with legacy links: {legacy:?}"
    );
}
