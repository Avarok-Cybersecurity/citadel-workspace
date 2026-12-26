//! Atom payloads: one append-only buffer for all of them, so loading a snapshot copies each
//! payload into it instead of allocating one buffer per atom.

use super::Doc;
use crate::id::Id;
use crate::item::AtomKind;

impl Doc {
    /// The payload of atom `index`.
    pub(crate) fn atom_bytes(&self, index: u32) -> &[u8] {
        let (start, len) = self.atoms[index as usize];
        &self.atom_buf[start as usize..(start + len) as usize]
    }

    /// Stores the payload of atom `id` of `kind`; its index, or `None` past 4 GiB of payloads.
    pub(crate) fn push_atom(&mut self, kind: AtomKind, id: Id, payload: &[u8]) -> Option<u32> {
        let index = u32::try_from(self.atoms.len()).ok()?;
        let start = u32::try_from(self.atom_buf.len()).ok()?;
        let len = u32::try_from(payload.len()).ok()?;
        start.checked_add(len)?;
        self.atom_buf.extend_from_slice(payload);
        self.atoms.push((start, len));
        if kind == AtomKind::Inline {
            self.inline_atoms.push((index, id));
        }
        Some(index)
    }
}
