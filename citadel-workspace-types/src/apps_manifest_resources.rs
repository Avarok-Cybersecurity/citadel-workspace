//! Manifest format 2: every file of a release, each with its SHA-256 (decision D3,
//! docs/plans/citadel-apps-encapsulation-3-registry.md §3.1). Both signatures cover the manifest's
//! exact bytes, so they cover every digest listed here; a client hashes each downloaded file
//! against its entry before using it.

use crate::apps_manifest::{AppManifest, MANIFEST_FORMAT};
use crate::apps_manifest_check::{distinct, lower_hex, ManifestRefusal};
use crate::apps_manifest_check_parts::MAX_ARTIFACT_BYTES;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// The format that also lists every file, with its digest (`resources`).
pub const MANIFEST_FORMAT_RESOURCES: u32 = 2;
/// The most files one release may list.
pub const MAX_RESOURCES: usize = 256;
/// The most bytes all of a release's files may add up to.
pub const MAX_RELEASE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_RESOURCE_PATH_BYTES: usize = 256;

/// One file of a release.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(deny_unknown_fields)]
pub struct ResourceRef {
    /// Relative, `/`-separated; no empty, `.` or `..` segment.
    pub path: String,
    /// 64 lowercase hex characters.
    pub sha256: String,
    pub bytes: u32,
    pub kind: ResourceKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum ResourceKind {
    /// A wasm module; the manifest's `artifact` is one of these.
    Module,
    /// The JavaScript of a glue release.
    Glue,
    /// Anything else the app reads: fonts, patterns, images.
    Asset,
}

fn path_ok(path: &str) -> bool {
    path.len() <= MAX_RESOURCE_PATH_BYTES
        && path.split('/').all(|part| {
            !part.is_empty()
                && part != "."
                && part != ".."
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        })
}

/// Format 1 lists no files; format 2 lists every one, the entry module among them.
pub(crate) fn check_format_and_resources(manifest: &AppManifest) -> Result<(), ManifestRefusal> {
    let refuse = |why: &str| Err(ManifestRefusal::Resources(why.to_string()));
    match (manifest.format, &manifest.resources) {
        (MANIFEST_FORMAT, None) => Ok(()),
        (MANIFEST_FORMAT, Some(_)) => refuse("format 1 lists no resources"),
        (MANIFEST_FORMAT_RESOURCES, None) => refuse("format 2 lists every file"),
        (MANIFEST_FORMAT_RESOURCES, Some(resources)) => {
            if resources.is_empty() || resources.len() > MAX_RESOURCES {
                return refuse("none, or more than 256");
            }
            if !distinct(resources.iter().map(|r| &r.path)) {
                return refuse("a path is listed twice");
            }
            for resource in resources {
                if !path_ok(&resource.path) {
                    return refuse("a path is not a plain relative path");
                }
                if !lower_hex(&resource.sha256, 64) {
                    return refuse("a sha256 is not 64 lowercase hex characters");
                }
                if resource.bytes == 0 || resource.bytes > MAX_ARTIFACT_BYTES {
                    return refuse("a file is not within 1..=8 MiB");
                }
            }
            let total: u64 = resources.iter().map(|r| u64::from(r.bytes)).sum();
            if total > MAX_RELEASE_BYTES {
                return refuse("the files add up to more than 64 MiB");
            }
            let entry = &manifest.artifact;
            let listed = resources.iter().any(|r| {
                r.kind == ResourceKind::Module && r.sha256 == entry.sha256 && r.bytes == entry.bytes
            });
            if !listed {
                return refuse("the entry module is not listed as a module");
            }
            Ok(())
        }
        _ => Err(ManifestRefusal::Format),
    }
}
