//! One version of one path in a shared folder, and which versions stand.
//!
//! Every change is a [`Version`] that names the versions it replaces. Merging two members' copies
//! is a union: a version stands until another one that knew of it takes its place. So copies that
//! met every change agree whatever the order they arrived in, two people changing the same file
//! at once leaves both versions standing, and nothing disappears because someone's copy lacks it:
//! a deletion is itself a version ([`Kind::Gone`]).

use crate::blob::{sha, Sha};
use crate::fs::sandboxed;
use citadel_app_sdk_types::{encode, Bytes};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

/// A version's id: the start of its hash, so equal versions made twice are one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "Bytes", into = "Bytes")]
pub(crate) struct Id(pub [u8; 16]);

impl From<Id> for Bytes {
    fn from(id: Id) -> Bytes {
        Bytes(id.0.to_vec())
    }
}

impl TryFrom<Bytes> for Id {
    type Error = &'static str;
    fn try_from(bytes: Bytes) -> Result<Id, &'static str> {
        bytes.0.try_into().map(Id).map_err(|_| "an id is 16 bytes")
    }
}

impl Id {
    /// What a version remembers of another one.
    pub fn trace(&self) -> Trace {
        let mut trace = [0; 8];
        trace.copy_from_slice(&self.0[..8]);
        trace
    }
}

pub(crate) type Trace = [u8; 8];

/// The versions a version remembers replacing, newest first. A copy further behind than this
/// brings its old version back beside the new one; it loses nothing.
pub(crate) const PAST: usize = 512;

/// Up to [`PAST`] traces, end to end.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Past(Bytes);

impl Past {
    fn traces(&self) -> impl Iterator<Item = &Trace> {
        self.0 .0.as_chunks::<8>().0.iter()
    }

    fn contains(&self, id: &Id) -> bool {
        self.traces().any(|t| *t == id.trace())
    }

    fn is_sound(&self) -> bool {
        self.0 .0.len() <= PAST * 8 && self.0 .0.len().is_multiple_of(8)
    }

    fn of(old: &[&Version]) -> Past {
        let mut seen = BTreeSet::new();
        let mut bytes = Vec::new();
        let ids: Vec<Trace> = old.iter().map(|v| v.id().trace()).collect();
        let before = old.iter().flat_map(|v| v.past.traces());
        for trace in ids.iter().chain(before) {
            if seen.len() < PAST && seen.insert(trace) {
                bytes.extend(trace);
            }
        }
        Past(Bytes(bytes))
    }
}
/// The longest path of a shared folder's file.
pub(crate) const MAX_PATH_BYTES: usize = 200;
const MAX_AUTHOR_BYTES: usize = 128;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum Kind {
    File {
        len: u32,
        sha: Bytes,
    },
    Dir,
    /// Deleted, on purpose.
    Gone,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Version {
    pub path: String,
    pub kind: Kind,
    /// Who made it, as the member who passed it on says.
    pub author: String,
    /// How many changes led here, no more than `u32::MAX`: a member may say any number.
    pub depth: u32,
    pub past: Past,
}

impl Version {
    /// A change of `path` that replaces `old`.
    pub fn after(old: &[&Version], path: &str, kind: Kind, author: &str) -> Version {
        Version {
            path: path.into(),
            kind,
            author: author.into(),
            depth: old
                .iter()
                .map(|v| v.depth.saturating_add(1))
                .max()
                .unwrap_or(0),
            past: Past::of(old),
        }
    }

    pub fn id(&self) -> Id {
        let mut id = [0; 16];
        id.copy_from_slice(&sha(&encode(self))[..16]);
        Id(id)
    }

    pub fn content(&self) -> Option<(Sha, usize)> {
        match &self.kind {
            Kind::File { len, sha } => Some((sha.0.as_slice().try_into().ok()?, *len as usize)),
            Kind::Dir | Kind::Gone => None,
        }
    }

    /// Whether a member's program could have made it: it comes from outside.
    pub fn is_sound(&self, max_file_bytes: usize) -> bool {
        let clean = sandboxed(Path::new(&self.path));
        let path = !self.path.is_empty()
            && self.path.len() <= MAX_PATH_BYTES
            && clean.is_ok_and(|p| p.to_str() == Some(self.path.as_str()));
        let kind = match &self.kind {
            Kind::File { len, sha } => sha.0.len() == 32 && *len as usize <= max_file_bytes,
            Kind::Dir | Kind::Gone => true,
        };
        path && kind && self.past.is_sound() && self.author.len() <= MAX_AUTHOR_BYTES
    }
}

/// The versions that stand, by path.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Tree {
    standing: BTreeMap<String, BTreeMap<Id, Version>>,
}

impl Tree {
    pub fn all(&self) -> impl Iterator<Item = (&Id, &Version)> {
        self.standing.values().flatten()
    }

    pub fn at(&self, path: &str) -> impl Iterator<Item = (&Id, &Version)> {
        self.standing.get(path).into_iter().flatten()
    }

    pub fn count(&self) -> usize {
        self.standing.values().map(BTreeMap::len).sum()
    }

    /// The bytes of every file's contents that stand.
    pub fn content_bytes(&self) -> usize {
        self.all()
            .filter_map(|(_, v)| v.content())
            .map(|(_, len)| len)
            .sum()
    }

    /// Every version that stands, or did until one that stands replaced it.
    pub fn known(&self) -> BTreeSet<Trace> {
        let mut known = BTreeSet::new();
        for (id, v) in self.all() {
            known.insert(id.trace());
            known.extend(v.past.traces().copied());
        }
        known
    }

    pub fn knows(&self, version: &Version) -> bool {
        let id = version.id();
        self.at(&version.path)
            .any(|(standing, v)| *standing == id || v.past.contains(&id))
    }

    pub fn get(&self, id: &Id) -> Option<&Version> {
        self.all()
            .find(|(standing, _)| *standing == id)
            .map(|(_, v)| v)
    }

    /// Takes `version` in. `None` when it was known; else the versions it replaced.
    pub fn insert(&mut self, version: Version) -> Option<Vec<Version>> {
        if self.knows(&version) {
            return None;
        }
        let id = version.id();
        let here = self.standing.entry(version.path.clone()).or_default();
        let past = &version.past;
        let replaced = here.extract_if(.., |standing, _| past.contains(standing));
        let replaced = replaced.map(|(_, v)| v).collect();
        here.insert(id, version);
        Some(replaced)
    }
}
