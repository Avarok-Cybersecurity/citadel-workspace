//! Form and signature fields: where they are, and deleting one by replacing it.

use super::at;
use cdoc_crdt::{atom_at, Atom};
use cdoc_edit::{Command, Editor};
use cdoc_model::{FieldId, InlineContent};

/// The visible units holding a field, with the field's id, in document order.
pub fn fields(e: &Editor<'_>) -> Vec<(usize, FieldId)> {
    (0..e.doc().len())
        .filter_map(|i| match atom_at(e.doc(), i).expect("reads") {
            Some(Atom::Inline(InlineContent::FormField(f))) => Some((i, f.id)),
            Some(Atom::Inline(InlineContent::SignatureField(f))) => Some((i, f.id)),
            _ => None,
        })
        .collect()
}

/// Replaces the `n`-th field (wrapping) with a letter; typing over a selection holding a field
/// when the document has none.
pub fn replace_field(e: &Editor<'_>, n: u16) -> Command {
    let found = fields(e);
    let Some((unit, _)) = found.get(usize::from(n) % found.len().max(1)) else {
        return Command::InsertText("F".to_owned());
    };
    Command::Replace {
        from: at(e, *unit),
        to: at(e, unit + 1),
        text: "F".to_owned(),
    }
}

/// The field ids the model shows, in document order.
pub fn shown(e: &Editor<'_>) -> Vec<FieldId> {
    let mut out = Vec::new();
    for inline in e.model().inlines() {
        match &inline.content {
            InlineContent::FormField(f) => out.push(f.id.clone()),
            InlineContent::SignatureField(f) => out.push(f.id.clone()),
            _ => {}
        }
    }
    out
}
