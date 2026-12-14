//! A table's grid columns, each under a stable key rather than an index, so that edits of
//! different columns are different registers.
//!
//! The table atom's second payload part is a map, merged entry by entry (`fields.rs`):
//!
//! - `c<key>`: the column exists, with this width as written when it was added. Deleting the
//!   column removes this entry, and nothing but adding the column (or undoing its deletion)
//!   writes it.
//! - `w<key>`: the width a resize wrote. Resizing writes only this entry.
//!
//! The columns are the `c` entries in key order. A `w` entry whose `c` entry is absent belongs
//! to a deleted column and is dropped when the table is read, so a resize racing a delete of
//! its column leaves no extra column, identically on every replica. Two resizes of different
//! columns are different registers and both survive; two of one column resolve like any
//! register (the greatest client wins).
//!
//! A key is lowercase hex digits that never end in `0`, compared as a string. A column added
//! between two others takes a key strictly between theirs, followed by its writer's id, so
//! keys never collide and concurrent additions at one place order the same on every replica.

use super::fields::FieldChanges;
use crate::codec::raw::seq_items;
use crate::codec::{from_bytes, to_bytes, CodecError};
use crate::id::Id;
use cdoc_model::Length;
use std::collections::BTreeMap;

/// Where a column sits among its table's columns, and what names it.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct ColumnKey(String);

/// A grid column of a table atom.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Column {
    /// Its stable key.
    pub key: ColumnKey,
    /// Its width.
    pub width: Length,
}

const CREATED: &str = "c";
const RESIZED: &str = "w";
/// The table atom's payload part holding the columns (`fields.rs` paths).
const PART: &str = "1.";

impl ColumnKey {
    /// The keys of a new table's `n` columns, in order.
    #[must_use]
    pub fn initial(n: usize) -> Vec<Self> {
        let width = format!("{n:x}").len();
        (0..n).map(|i| Self(format!("{i:0width$x}1"))).collect()
    }

    /// A key strictly between `left` and `right` (`None`: no column on that side), unique to
    /// `writer`, the id of the write that adds the column.
    #[must_use]
    pub fn between(left: Option<&Self>, right: Option<&Self>, writer: Id) -> Self {
        let place = hex(&between(
            &left.map_or_else(Vec::new, digits),
            right.map(digits).as_deref(),
        ));
        Self(format!(
            "{place}{:016x}{:016x}1",
            writer.client.0, writer.clock
        ))
    }

    /// The key a column after `left` that the table shows but never stored gets when it is
    /// first written: the same on every replica that writes it from the same columns, so
    /// two replicas storing it concurrently store one column.
    #[must_use]
    pub fn after(left: Option<&Self>) -> Self {
        let mut key = hex(&between(&left.map_or_else(Vec::new, digits), None));
        key.push('1');
        Self(key)
    }

    fn parse(text: &str) -> Result<Self, CodecError> {
        let valid = text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if !valid || text.is_empty() || text.ends_with('0') {
            return Err(CodecError::Message(format!("{text:?} is no column key")));
        }
        Ok(Self(text.to_owned()))
    }
}

/// The new table's columns of these widths.
#[must_use]
pub fn columns(widths: &[Length]) -> Vec<Column> {
    ColumnKey::initial(widths.len())
        .into_iter()
        .zip(widths)
        .map(|(key, &width)| Column { key, width })
        .collect()
}

fn digits(key: &ColumnKey) -> Vec<u8> {
    key.0
        .bytes()
        .map(|b| match b {
            b'0'..=b'9' => b - b'0',
            _ => b - b'a' + 10,
        })
        .collect()
}

fn hex(digits: &[u8]) -> String {
    digits
        .iter()
        .map(|&d| char::from_digit(u32::from(d), 16).expect("a hex digit"))
        .collect()
}

/// Digits strictly between `low` and `high` (`None`: unbounded) and never a prefix of `high`,
/// so that anything appended keeps them between. `low < high`, and `high` never ends in `0`.
fn between(low: &[u8], high: Option<&[u8]>) -> Vec<u8> {
    let mut high = high;
    let mut out = Vec::new();
    for i in 0.. {
        let lo = low.get(i).copied().unwrap_or(0);
        let hi = high.map_or(16, |h| h.get(i).copied().unwrap_or(0));
        if hi > lo + 1 {
            out.push(u8::midpoint(lo, hi));
            break;
        }
        out.push(lo);
        if hi == lo + 1 {
            // Below `high` at this digit already: whatever follows stays below it.
            high = None;
        }
    }
    out
}

/// The stored map: created and resized widths by key.
type Stored = (BTreeMap<ColumnKey, Length>, BTreeMap<ColumnKey, Length>);

fn stored(map: BTreeMap<String, Length>) -> Result<Stored, CodecError> {
    let (mut created, mut resized) = (BTreeMap::new(), BTreeMap::new());
    for (name, width) in map {
        if let Some(key) = name.strip_prefix(CREATED) {
            created.insert(ColumnKey::parse(key)?, width);
        } else if let Some(key) = name.strip_prefix(RESIZED) {
            resized.insert(ColumnKey::parse(key)?, width);
        } else {
            return Err(CodecError::Message(format!("{name:?} is no column entry")));
        }
    }
    Ok((created, resized))
}

/// The encoded map of a new table atom's columns.
pub(super) fn encode(columns: &[Column]) -> BTreeMap<String, Length> {
    columns
        .iter()
        .map(|c| (format!("{CREATED}{}", c.key.0), c.width))
        .collect()
}

/// The columns of a stored map: its created entries in key order, each as wide as its resize
/// says, if any. Resizes of deleted columns are dropped.
pub(super) fn decode(map: BTreeMap<String, Length>) -> Result<Vec<Column>, CodecError> {
    let (created, resized) = stored(map)?;
    Ok(created
        .into_iter()
        .map(|(key, width)| {
            let width = resized.get(&key).copied().unwrap_or(width);
            Column { key, width }
        })
        .collect())
}

/// The writes that make the table whose properties are `current` (encoded) have `columns`:
/// a resize for each column kept with a new width, an addition for each new column, a
/// deletion for each column gone.
pub(super) fn writes(current: &[u8], columns: &[Column]) -> Result<FieldChanges, CodecError> {
    let part = seq_items(current, 2)?[1];
    let (created, resized) = stored(from_bytes(part)?)?;
    let path = |kind: &str, key: &ColumnKey| format!("{PART}{kind}{}", key.0);
    let mut out = Vec::new();
    for c in columns {
        let width = Some(to_bytes(&c.width)?);
        match created.get(&c.key) {
            Some(&was) if resized.get(&c.key).copied().unwrap_or(was) == c.width => {}
            Some(_) => out.push((path(RESIZED, &c.key), width)),
            None => {
                if resized.contains_key(&c.key) {
                    out.push((path(RESIZED, &c.key), width.clone()));
                }
                out.push((path(CREATED, &c.key), width));
            }
        }
    }
    for key in created.keys() {
        if !columns.iter().any(|c| c.key == *key) {
            out.push((path(CREATED, key), None));
        }
    }
    Ok(out)
}

/// `now` with every column whose state differs between `previous` and `written` put back as
/// `previous` had it (present with its width, or absent), in key order.
pub(super) fn revert(now: Vec<Column>, previous: &[Column], written: &[Column]) -> Vec<Column> {
    let state = |cols: &[Column], key: &ColumnKey| cols.iter().find(|c| c.key == *key).cloned();
    let mut out: BTreeMap<ColumnKey, Length> = now.into_iter().map(|c| (c.key, c.width)).collect();
    for key in previous.iter().chain(written).map(|c| &c.key) {
        let (was, wrote) = (state(previous, key), state(written, key));
        if was != wrote {
            match was {
                Some(c) => out.insert(c.key, c.width),
                None => out.remove(key),
            };
        }
    }
    out.into_iter()
        .map(|(key, width)| Column { key, width })
        .collect()
}

/// Whether `path` names a column entry, which [`writes`] handles instead of the field diff.
pub(super) fn is_column(path: &str) -> bool {
    path.starts_with(PART)
}

#[cfg(test)]
mod tests;
