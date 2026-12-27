//! The paths a Citadel folder takes: relative, `/`-separated, and never out of the folder.
//!
//! This is the friendly half of the rule. The binding half is the host's: a folder's files are
//! values under keys the host files under the install and the member, so no spelling of a path
//! addresses anything else, whether or not it passed here.

use std::ffi::OsStr;
use std::io::{Error, ErrorKind, Result};
use std::path::{Path, PathBuf};

pub const MAX_NAME_BYTES: usize = 200;

/// Names Windows gives to devices, with any extension: a folder copied to such a disk must not
/// meet one.
fn is_device(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    let upper = stem.to_ascii_uppercase();
    let numbered = |prefix: &str| {
        upper
            .strip_prefix(prefix)
            .is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit())
    };
    matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL") || numbered("COM") || numbered("LPT")
}

fn check_name(name: &str) -> std::result::Result<(), &'static str> {
    if name.len() > MAX_NAME_BYTES {
        return Err("the name is too long");
    }
    let barred =
        |c: char| c.is_control() || matches!(c, '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|');
    if name.contains(barred) {
        return Err("the name has a character file names cannot have");
    }
    if name.ends_with(['.', ' ']) {
        return Err("the name ends in a dot or a space");
    }
    if is_device(name) {
        return Err("the name is a device's");
    }
    Ok(())
}

/// `path` inside a folder, without `.` and doubled `/`. The folder itself is the empty path.
///
/// Absolute paths and `..` are `InvalidInput`; a name no file can have is `InvalidFilename`.
pub fn sandboxed(path: &Path) -> Result<PathBuf> {
    let refuse =
        |kind: ErrorKind, why: &str| Error::new(kind, format!("{}: {why}", path.display()));
    let text = path
        .to_str()
        .ok_or_else(|| refuse(ErrorKind::InvalidInput, "the path is not UTF-8"))?;
    if text.starts_with('/') {
        return Err(refuse(
            ErrorKind::InvalidInput,
            "the path must be relative to the folder",
        ));
    }
    let mut clean = String::with_capacity(text.len());
    for name in text.split('/').filter(|n| !matches!(*n, "" | ".")) {
        if name == ".." {
            return Err(refuse(
                ErrorKind::InvalidInput,
                "the path may not contain \"..\"",
            ));
        }
        check_name(name).map_err(|why| refuse(ErrorKind::InvalidFilename, why))?;
        if !clean.is_empty() {
            clean.push('/');
        }
        clean.push_str(name);
    }
    Ok(PathBuf::from(clean))
}

/// `rest` in `dir`, joined by `/` on every system. `Path::join` writes `\` on Windows, which a
/// folder's paths may not have.
pub(crate) fn within(dir: &Path, rest: impl AsRef<OsStr>) -> PathBuf {
    let mut path = dir.as_os_str().to_owned();
    if !path.is_empty() && !path.as_encoded_bytes().ends_with(b"/") {
        path.push("/");
    }
    path.push(rest);
    PathBuf::from(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_put_in_a_folder_with_a_slash_on_every_system() {
        let text = |dir: &str| within(Path::new(dir), "x").to_str().unwrap().to_owned();
        assert_eq!(text(""), "x");
        assert_eq!(text("a/b"), "a/b/x");
        assert_eq!(text("/"), "/x");
        assert!(sandboxed(&within(Path::new("a"), "x")).is_ok());
    }

    fn kind(path: &str) -> ErrorKind {
        sandboxed(Path::new(path)).unwrap_err().kind()
    }

    #[test]
    fn a_path_is_cleaned_and_stays_inside() {
        let clean = |p: &str| sandboxed(Path::new(p)).unwrap();
        assert_eq!(clean("a/./b//c.txt/"), PathBuf::from("a/b/c.txt"));
        assert_eq!(clean(""), PathBuf::new());
        assert_eq!(clean("."), PathBuf::new());
        assert_eq!(clean("..a/.hidden"), PathBuf::from("..a/.hidden"));
        assert_eq!(clean("console/com10"), PathBuf::from("console/com10"));
    }

    #[test]
    fn a_path_that_would_leave_is_refused() {
        for p in ["/etc/passwd", "..", "a/../../b", "a/../b", "//x"] {
            assert_eq!(kind(p), ErrorKind::InvalidInput, "{p}");
        }
        for p in [
            "C:\\x",
            "c:x",
            "a\\..\\b",
            "nul",
            "a/CON.txt",
            "com1",
            "x.",
            "x ",
            "a\0b",
            "a\nb",
        ] {
            assert_eq!(kind(p), ErrorKind::InvalidFilename, "{p:?}");
        }
        assert_eq!(kind(&"x".repeat(201)), ErrorKind::InvalidFilename);
    }
}
