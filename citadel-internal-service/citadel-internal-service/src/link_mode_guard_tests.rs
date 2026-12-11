//! Every node this repository builds takes the SDK's production link mode
//! (`LinkManagerMode::production`): none is left on legacy links.

use citadel_sdk::prelude::LinkManagerMode;
use std::path::{Path, PathBuf};

#[test]
fn production_nodes_are_managed() {
    let mode = LinkManagerMode::production().expect("the SDK refuses its own production policy");
    assert!(mode.managed().is_some(), "production nodes are managed");
}

/// Every non-test source file under `dir`, recursively.
fn sources(dir: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        if name.contains("test") {
            continue;
        }
        if path.is_dir() {
            sources(&path, found);
        } else if name.ends_with(".rs") {
            found.push(path);
        }
    }
}

/// Control: put `.with_link_manager(LinkManagerMode::Legacy)` back in service/src/main.rs and
/// this fails, naming the file.
#[test]
fn no_node_this_repository_builds_keeps_legacy_links() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let mut files = Vec::new();
    for dir in ["service/src", "citadel-internal-service/src"] {
        sources(&root.join(dir), &mut files);
    }
    assert!(
        files.iter().any(|f| f.ends_with("service/src/main.rs")),
        "the scan must reach the agent's own builder"
    );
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
