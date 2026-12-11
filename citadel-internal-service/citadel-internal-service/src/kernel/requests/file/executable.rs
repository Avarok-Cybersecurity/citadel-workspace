//! Which received files are programs or scripts, and so are never handed to the system's
//! default application (`ReceivedFileAction::Open`); revealing them in their folder is still
//! allowed. The one list of such types: the page asks the agent (`Inspect`), never keeps its own.
//!
//! The same list on every platform, whatever this agent runs on: a received file's name is
//! the sender's choice, and a type harmless here may be a program on the next machine it is
//! copied to. Pure.

use std::ffi::OsStr;
use std::path::Path;

/// Extensions, lower-case and without the dot, that run code when opened on some system.
pub(crate) const EXECUTABLE_EXTENSIONS: &[&str] = &[
    // Windows programs, installers, shortcuts and control-panel items.
    "exe",
    "bat",
    "cmd",
    "com",
    "scr",
    "pif",
    "msi",
    "msp",
    "lnk",
    "cpl",
    "hta",
    "msc",
    "gadget",
    "reg",
    "url",
    "dll",
    "jar",
    "js",
    "jse",
    "vbs",
    "vbe",
    "wsf",
    "wsh",
    "ps1",
    "psm1",
    "xpi",
    // macOS bundles, installers, scripts and location files.
    "app",
    "command",
    "tool",
    "dmg",
    "pkg",
    "mpkg",
    "scpt",
    "applescript",
    "workflow",
    "action",
    "definition",
    "webloc",
    "inetloc",
    "terminal",
    "dylib",
    // Unix shells, interpreters, packages and binaries.
    "sh",
    "bash",
    "zsh",
    "csh",
    "ksh",
    "py",
    "pl",
    "rb",
    "php",
    "run",
    "bin",
    "appimage",
    "deb",
    "rpm",
    "desktop",
    "elf",
    "so",
];

/// Any of the owner, group or other execute bits.
const EXEC_BITS: u32 = 0o111;

/// Whether `path`'s name ends in a program or script extension, in any letter case.
/// Trailing dots and spaces are ignored, as Windows ignores them: `a.exe. ` is `a.exe`.
pub(crate) fn has_executable_extension(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(OsStr::to_str) else {
        // A name that is not UTF-8 cannot be matched against the list: treat it as a program.
        return path.file_name().is_some();
    };
    let name = name.trim_end_matches(['.', ' ']);
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => {
            let ext = ext.to_ascii_lowercase();
            EXECUTABLE_EXTENSIONS.contains(&ext.as_str())
        }
        _ => false,
    }
}

/// Whether a Unix permission `mode` lets anyone execute the file.
pub(crate) fn has_exec_bit(mode: u32) -> bool {
    mode & EXEC_BITS != 0
}

/// Whether the regular file at `path`, with `metadata`, may be opened with the system's
/// default application.
pub(crate) fn openable(path: &Path, metadata: &std::fs::Metadata) -> bool {
    !has_executable_extension(path) && !exec_bit_set(metadata)
}

#[cfg(unix)]
fn exec_bit_set(metadata: &std::fs::Metadata) -> bool {
    has_exec_bit(std::os::unix::fs::PermissionsExt::mode(
        &metadata.permissions(),
    ))
}

#[cfg(not(unix))]
fn exec_bit_set(_metadata: &std::fs::Metadata) -> bool {
    false
}

#[cfg(test)]
#[path = "executable_tests.rs"]
mod tests;
