//! What a person sees of a [`Tree`]: one name per file, with every version that stands.
//!
//! - Where several versions of a file stand, one keeps the name (the most changed, then the
//!   greater id: the same on every copy) and each other is shown beside it as
//!   `name (conflict from bob 1a2b3c4d).ext`.
//! - A change made while someone else deleted the file wins over the deletion.
//! - A directory is there while it was made and not deleted, or while anything is in it: a file
//!   added to a directory someone deleted meanwhile keeps its directory.

use super::version::{Id, Kind, Tree, Version};
use crate::blob::hex;
use std::collections::BTreeMap;

const MAX_STEM_BYTES: usize = 100;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Shown {
    Dir,
    File(Id),
}

fn cut(text: &str, max: usize) -> &str {
    let mut end = text.len().min(max);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn conflict_name(version: &Version, id: &Id) -> String {
    let path = version.path.as_str();
    let (dir, name) = path.rsplit_once('/').unwrap_or(("", path));
    let (stem, ext) = match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem, format!(".{}", cut(ext, 20))),
        _ => (name, String::new()),
    };
    let plain = |c: char| {
        if c.is_alphanumeric() || matches!(c, '-' | '_') {
            c
        } else {
            '_'
        }
    };
    let author: String = cut(&version.author, 40).chars().map(plain).collect();
    let stem = cut(stem, MAX_STEM_BYTES);
    let slash = if dir.is_empty() { "" } else { "/" };
    format!(
        "{dir}{slash}{stem} (conflict from {author} {}){ext}",
        hex(&id.0[..4])
    )
}

/// Every shown path and what it is, sorted.
pub(crate) fn view(tree: &Tree) -> BTreeMap<String, Shown> {
    let mut shown = BTreeMap::new();
    for (_, v) in tree.all().filter(|(_, v)| v.kind != Kind::Gone) {
        if v.kind == Kind::Dir {
            shown.insert(v.path.clone(), Shown::Dir);
        }
        for (at, _) in v.path.match_indices('/') {
            shown.insert(v.path[..at].to_string(), Shown::Dir);
        }
    }
    let mut files: Vec<(&Id, &Version)> =
        tree.all().filter(|(_, v)| v.content().is_some()).collect();
    files.sort_by(|a, b| (b.1.depth, b.0).cmp(&(a.1.depth, a.0)));
    let mut beside = Vec::new();
    for (id, v) in files {
        if shown.contains_key(&v.path) {
            beside.push((conflict_name(v, id), *id));
        } else {
            shown.insert(v.path.clone(), Shown::File(*id));
        }
    }
    for (name, id) in beside {
        shown.entry(name).or_insert(Shown::File(id));
    }
    shown
}

/// The versions that write `kind` at the shown `path`. `now` is what is shown there.
pub(crate) fn change(
    tree: &Tree,
    now: Option<Shown>,
    path: &str,
    kind: Kind,
    me: &str,
) -> Vec<Version> {
    let shown = match now {
        Some(Shown::File(id)) => tree.get(&id),
        _ => None,
    };
    let mut changes = Vec::new();
    let mut replaces: Vec<&Version> = Vec::new();
    match shown {
        // A version shown beside another file: writing to its name makes that name a file of its
        // own, and settles the version it came from.
        Some(v) if v.path != path => {
            changes.push(Version::after(&[v], &v.path, Kind::Gone, me));
            if kind == Kind::Gone {
                return changes;
            }
        }
        Some(v) => replaces.push(v),
        None => {}
    }
    let settled = |v: &&Version| match kind {
        Kind::Gone if shown.is_none() => v.kind == Kind::Dir,
        _ => v.kind == Kind::Gone,
    };
    replaces.extend(tree.at(path).map(|(_, v)| v).filter(settled));
    changes.push(Version::after(&replaces, path, kind, me));
    changes
}
