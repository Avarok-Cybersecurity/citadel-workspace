//! Renumbering the previous layout's tail: its lines and cells name their blocks by index,
//! which the edits before them moved.

use crate::ir::{Page, Provenance, Region};

/// Lines and cells of the previous layout from after the last edit, put in the new block
/// numbering: a body block of section `section` moves by `delta` (what the edits, all before
/// it, added). Whether any moved.
pub(super) fn renumber<'p>(
    froms: impl Iterator<Item = &'p mut Provenance>,
    section: usize,
    delta: i64,
) -> bool {
    if delta == 0 {
        return false;
    }
    let mut any = false;
    for from in froms {
        let Region::Body { section: s } = from.region else {
            continue;
        };
        if let (true, Some(block)) = (
            usize::try_from(s).is_ok_and(|s| s == section),
            from.path.first_mut(),
        ) {
            *block = u32::try_from(i64::from(*block) + delta).unwrap_or(u32::MAX);
            any = true;
        }
    }
    any
}

/// Every provenance on `page` from line `lines` and cell `cells` on.
pub(super) fn froms(
    page: &mut Page,
    lines: usize,
    cells: usize,
) -> impl Iterator<Item = &mut Provenance> {
    let lines = page.lines[lines..].iter_mut().map(|l| &mut l.from);
    lines.chain(page.cells[cells..].iter_mut().map(|c| &mut c.from))
}
