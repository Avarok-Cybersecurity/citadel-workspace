use std::env;
use std::path::{Path, PathBuf};

// The pure half of the agreement rule, shared with the crate so it has tests.
// A build script is not a test target; logic that lives only here is asserted
// rather than known.
include!("src/dependency_agreement.rs");

fn main() {
    // Canonical, so a build reaching this crate through a symlink (citadel-workspace-codec/parent/)
    // checks and writes the real checkout rather than the directory holding the link.
    let manifest: PathBuf = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap())
        .canonicalize()
        .unwrap();
    let workspace_root: &Path = manifest.parent().unwrap();

    check_dependency_agreement(workspace_root);

    // Get the output directory for TypeScript types
    let out_dir = workspace_root
        .join("citadel-workspace-client-ts")
        .join("src")
        .join("types");

    // Create the directory if it doesn't exist
    std::fs::create_dir_all(&out_dir).unwrap();

    // Set the TS_RS_EXPORT_DIR environment variable
    env::set_var("TS_RS_EXPORT_DIR", out_dir.to_str().unwrap());

    println!("cargo:rerun-if-changed=src/lib.rs");
    println!("cargo:rerun-if-changed=src/structs.rs");
    // Both lock files, so a `cargo update` in either workspace re-runs the
    // agreement check rather than leaving yesterday's verdict cached.
    println!("cargo:rerun-if-changed=../Cargo.lock");
    println!("cargo:rerun-if-changed=../citadel-internal-service/Cargo.lock");
    println!("cargo:rerun-if-changed=src/dependency_agreement.rs");
}

/// Every cargo workspace here must build against the SAME revision of a shared git
/// dependency.
///
/// The parent and the agent are separate cargo workspaces with separate lock
/// files. `cargo update citadel_sdk` in one and not the other compiles cleanly
/// in both and fails at runtime -- CLAUDE.md records the symptoms, and none of
/// them is a compile error: "rekey timeouts, P2P connection hangs, protocol
/// errors".
///
/// Missing lock files are skipped, not reported. The Docker images copy
/// specific crates; a check that only works in one of the two places it runs is
/// worse than none.
///
/// `SKIP_DEPENDENCY_AGREEMENT=1` opts out, spelled like the `SKIP_WASM_BUILD`
/// beside it.
fn check_dependency_agreement(workspace_root: &Path) {
    println!("cargo:rerun-if-env-changed=SKIP_DEPENDENCY_AGREEMENT");
    if env::var("SKIP_DEPENDENCY_AGREEMENT").is_ok() {
        println!("cargo:warning=SKIP_DEPENDENCY_AGREEMENT set; shared git pins were not compared.");
        return;
    }

    let mut locks: Vec<(String, Vec<GitPackage>)> = Vec::new();
    for (label, dir) in [("parent", ""), ("agent", "citadel-internal-service")] {
        let file: PathBuf = workspace_root.join(dir).join("Cargo.lock");
        let Ok(text) = std::fs::read_to_string(&file) else {
            continue;
        };
        locks.push((label.to_string(), parse_git_packages(&text)));
    }

    // One lock file compares against nothing. Say so rather than reporting
    // agreement: "no disagreements found" over a single input is the shape of a
    // check that cannot fail.
    if locks.len() < 2 {
        return;
    }

    let found: Vec<Disagreement> = disagreements(&locks);
    if found.is_empty() {
        return;
    }

    let mut lines: Vec<String> = Vec::new();
    for d in &found {
        let pins: Vec<String> = d
            .pins
            .iter()
            .map(|(label, rev)| format!("{label} -> {rev}"))
            .collect();
        lines.push(format!(
            "{} ({}): {}",
            d.name,
            d.repository,
            pins.join(", ")
        ));
    }
    for line in &lines {
        println!("cargo:warning={line}");
    }
    panic!(
        "\n\n{} shared git dependenc(ies) are pinned to different revisions across these \
         workspaces:\n  {}\n\n\
         Update every workspace together. From the repository root:\n\
         \x20 cargo update <crate> && (cd citadel-internal-service && cargo update <crate>)\n\n\
         This compiles cleanly either way and fails at runtime -- rekey timeouts, P2P \
         connection hangs, protocol errors. Set SKIP_DEPENDENCY_AGREEMENT=1 to build anyway.\n",
        found.len(),
        lines.join("\n  "),
    );
}
