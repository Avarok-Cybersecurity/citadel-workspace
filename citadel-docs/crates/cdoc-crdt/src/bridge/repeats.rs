//! Field ids that appear more than once. Undo puts deleted content back as new units, so two
//! people who delete one form or signature field at once and both undo restore two copies
//! with one id, which a document may not hold. Neither undo can see the other, so the rule is
//! applied when the sequence is read: of the visible copies of one id, the one whose unit has
//! the lowest id (client, then clock) is the field, and every other copy reads as one
//! zero-width space ([`HIDDEN`]), one unit as the atom is, so positions and offsets still
//! count the same. Every replica holding the same units hides the same copies, and every walk
//! (a whole document, or the blocks an editor re-reads) asks this one function.

use super::{Atom, BridgeError};
use crate::codec::raw::map_entries;
use crate::codec::to_bytes;
use crate::doc::Doc;
use crate::id::Id;
use crate::item::AtomKind;
use cdoc_model::{FieldId, InlineContent};
use std::collections::{BTreeMap, BTreeSet};

/// What a hidden copy reads as.
pub const HIDDEN: &str = "\u{200B}";

/// The key of an inline's kind in its encoded map, and the kinds that are fields
/// (`InlineContent`'s serde names; `tests::field_tags_are_the_models` holds them to it).
const TAG: &str = "type";
const FIELD_TAGS: [&str; 2] = ["formField", "signatureField"];

/// The field id an inline holds, if it is a field.
pub(super) const fn field_id(content: &InlineContent) -> Option<&FieldId> {
    match content {
        InlineContent::FormField(f) => Some(&f.id),
        InlineContent::SignatureField(f) => Some(&f.id),
        _ => None,
    }
}

fn field_tags() -> Result<Vec<Vec<u8>>, BridgeError> {
    Ok(FIELD_TAGS
        .iter()
        .map(to_bytes)
        .collect::<Result<Vec<_>, _>>()?)
}

/// The id of the field atom `index` holds, if it holds one and is not deleted. Only a field is
/// decoded: its kind's tag (`tags`, encoded) is read from the encoded map first.
fn field_at(doc: &Doc, index: u32, tags: &[Vec<u8>]) -> Result<Option<FieldId>, BridgeError> {
    let payload = doc.atom_bytes(index);
    // A deleted atom's payload is gone.
    if payload.is_empty() {
        return Ok(None);
    }
    let tag = map_entries(payload)?.into_iter().find(|(k, _)| *k == TAG);
    if !tag.is_some_and(|(_, v)| tags.iter().any(|t| t.as_slice() == v)) {
        return Ok(None);
    }
    match Atom::decode(AtomKind::Inline, payload)? {
        Atom::Inline(content) => Ok(field_id(&content).cloned()),
        _ => Ok(None),
    }
}

/// The visible field atoms among `atoms` (payload index and unit), with their ids.
fn fields_in(doc: &Doc, atoms: &[(u32, Id)]) -> Result<Vec<FieldAtom>, BridgeError> {
    let tags = field_tags()?;
    let mut out = Vec::new();
    for &(index, unit) in atoms {
        if let Some(id) = field_at(doc, index, &tags)? {
            out.push(FieldAtom { index, unit, id });
        }
    }
    Ok(out)
}

/// One visible field atom.
#[derive(Debug, Clone)]
struct FieldAtom {
    index: u32,
    unit: Id,
    id: FieldId,
}

/// Every copy but the kept one (the lowest unit) of each repeated id.
fn hidden_among(copies: &[FieldAtom]) -> BTreeSet<Id> {
    let mut by_id: BTreeMap<&FieldId, Vec<Id>> = BTreeMap::new();
    for c in copies {
        by_id.entry(&c.id).or_default().push(c.unit);
    }
    let mut hidden = BTreeSet::new();
    for mut units in by_id.into_values() {
        units.sort_unstable();
        hidden.extend(units.into_iter().skip(1));
    }
    hidden
}

/// The units of every visible copy of a repeated field id except the one kept: the units a
/// walk reads as [`HIDDEN`].
pub fn hidden_fields(doc: &Doc) -> Result<BTreeSet<Id>, BridgeError> {
    Ok(hidden_among(&fields_in(doc, &doc.inline_atoms)?))
}

/// [`hidden_fields`] kept across the edits of one replica: an edit costs a look at the inline
/// atoms added since and at the field atoms held, and the copies are sorted again only when a
/// field atom arrived or was deleted.
#[derive(Debug, Clone)]
pub struct HiddenFields {
    /// The visible field atoms.
    copies: Vec<FieldAtom>,
    hidden: BTreeSet<Id>,
    /// How many of the replica's inline atoms were read.
    seen: usize,
}

impl HiddenFields {
    /// The copies `doc` hides now.
    pub fn new(doc: &Doc) -> Result<Self, BridgeError> {
        let copies = fields_in(doc, &doc.inline_atoms)?;
        Ok(Self {
            hidden: hidden_among(&copies),
            copies,
            seen: doc.inline_atoms.len(),
        })
    }

    /// Brought up to date with `doc` (the replica this was made from, edited since, never
    /// reloaded); the units hidden or shown since, in either direction.
    pub fn refresh(&mut self, doc: &Doc) -> Result<Vec<Id>, BridgeError> {
        let before = self.copies.len();
        // A deleted atom's payload is gone.
        self.copies.retain(|c| !doc.atom_bytes(c.index).is_empty());
        let deleted = self.copies.len() != before;
        let arrived = fields_in(doc, doc.inline_atoms.get(self.seen..).unwrap_or(&[]))?;
        self.seen = doc.inline_atoms.len();
        if !deleted && arrived.is_empty() {
            return Ok(Vec::new());
        }
        self.copies.extend(arrived);
        let now = hidden_among(&self.copies);
        let flipped = self.hidden.symmetric_difference(&now).copied().collect();
        self.hidden = now;
        Ok(flipped)
    }
}

#[cfg(test)]
mod tests {
    use super::{FIELD_TAGS, TAG};
    use crate::codec::raw::map_entries;
    use crate::codec::{from_bytes, to_bytes};
    use cdoc_model::{FieldId, FormField, FormFieldKind, InlineContent, SignatureField};

    #[test]
    fn field_tags_are_the_models() {
        let form = InlineContent::FormField(FormField {
            id: FieldId::new("f"),
            name: None,
            field: FormFieldKind::Checkbox { checked: false },
        });
        let signature = InlineContent::SignatureField(SignatureField {
            id: FieldId::new("s"),
            signer_role: "Client".to_owned(),
            label: None,
            anchor: None,
        });
        for (content, tag) in [(form, FIELD_TAGS[0]), (signature, FIELD_TAGS[1])] {
            let bytes = to_bytes(&content).unwrap();
            let entries = map_entries(&bytes).unwrap();
            let (_, value) = entries.into_iter().find(|(k, _)| *k == TAG).unwrap();
            assert_eq!(from_bytes::<String>(value).unwrap(), tag);
        }
    }
}
