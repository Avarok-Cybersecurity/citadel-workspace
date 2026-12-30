//! Where a node's published page stands on the web: the node's own segments, from the root down.
//!
//! The root is `/`; a node below it is `/engineering/team-a/`. A page's address is always derived
//! from its node this way, never stored as text of its own. `api` is kept free at every level for
//! the node's own API, and the names the workspace's host already answers are kept free at the
//! first. Pure.

use std::fmt;

/// Kept free at every level: `<path>/api/...` is the node's API.
pub const RESERVED_AT_EVERY_LEVEL: [&str; 1] = ["api"];

/// Kept free at the first level: what the workspace's own host answers, or will.
pub const RESERVED_AT_THE_ROOT: [&str; 14] = [
    "oauth",
    "apps",
    ".well-known",
    ".citadel",
    "_citadel",
    "pair",
    "sign-in",
    "assets",
    "wasm",
    "fonts",
    "workspace-codec",
    "oauth-consent",
    "robots.txt",
    "favicon.ico",
];

/// The longest one segment may be, a DNS label's length.
pub const MAX_SEGMENT_CHARS: usize = 63;

/// The page every path answers with.
pub const ENTRY_FILE: &str = "index.html";

/// Whether `segment` is kept free when it would stand `depth` levels below the root (0 is the
/// first level). Compared without case.
pub fn is_reserved(segment: &str, depth: usize) -> bool {
    let is = |name: &&str| name.eq_ignore_ascii_case(segment);
    RESERVED_AT_EVERY_LEVEL.iter().any(is) || (depth == 0 && RESERVED_AT_THE_ROOT.iter().any(is))
}

/// Why a path is not one a page can have.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PathRefusal {
    /// The name is the workspace's own to use.
    Reserved(String),
    /// Not lowercase letters, digits and the marks a name may hold.
    Malformed(String),
}

impl fmt::Display for PathRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Reserved(name) => write!(f, "“{name}” is kept free for the workspace itself"),
            Self::Malformed(name) => write!(f, "“{name}” cannot be part of an address"),
        }
    }
}

/// A node's place on the web.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct PublicPath(Vec<String>);

impl PublicPath {
    /// The workspace's own page.
    pub fn root() -> Self {
        Self(Vec::new())
    }

    /// The path of a node below this one, named by `segment`.
    pub fn child(&self, segment: &str) -> Result<Self, PathRefusal> {
        let plain = !segment.is_empty()
            && segment.len() <= MAX_SEGMENT_CHARS
            && segment
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            && !segment.starts_with('-')
            && !segment.ends_with('-');
        if is_reserved(segment, self.0.len()) {
            return Err(PathRefusal::Reserved(segment.to_string()));
        }
        if !plain {
            return Err(PathRefusal::Malformed(segment.to_string()));
        }
        let mut segments = self.0.clone();
        segments.push(segment.to_string());
        Ok(Self(segments))
    }

    /// Whether a file of this node's page may be called `file` (`index.html`, `css/site.css`).
    pub fn check_file(&self, file: &str) -> Result<(), PathRefusal> {
        for (below, segment) in file.split('/').enumerate() {
            if is_reserved(segment, self.0.len() + below) {
                return Err(PathRefusal::Reserved(segment.to_string()));
            }
            let plain = segment.len() <= MAX_SEGMENT_CHARS
                && segment.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit())
                && segment.bytes().all(|b| {
                    b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_' | b'.')
                });
            if !plain {
                return Err(PathRefusal::Malformed(file.to_string()));
            }
        }
        Ok(())
    }

    /// The address of `file` within this node's page.
    pub fn of_file(&self, file: &str) -> String {
        format!("{self}{file}")
    }
}

/// The address path, with the slash a folder ends in: `/`, `/engineering/team-a/`.
impl fmt::Display for PublicPath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "/")?;
        self.0
            .iter()
            .try_for_each(|segment| write!(f, "{segment}/"))
    }
}
