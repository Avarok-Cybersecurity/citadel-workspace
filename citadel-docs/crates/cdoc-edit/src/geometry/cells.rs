//! The body table cells laid out on a page, resolved to their cell nodes in the outline:
//! what a table's frame (its column and row borders, to resize) is read from.

use super::resolve::Resolver;
use crate::error::EditError;
use crate::outline::Outline;
use cdoc_crdt::Doc;
use cdoc_layout::{Page, Rect};

/// Each cell on `page` the outline can follow: its node and its box, in placing order.
pub(crate) fn cells_on(
    doc: &Doc,
    outline: &Outline,
    page: &Page,
) -> Result<Vec<(usize, Rect)>, EditError> {
    let mut resolver = Resolver::new(doc, outline)?;
    Ok(page
        .cells
        .iter()
        .filter_map(|c| resolver.cell(&c.from).map(|n| (n, c.rect)))
        .collect())
}
