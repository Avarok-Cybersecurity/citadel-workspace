//! The frames of the body tables laid out on a page: each table's sizes and its cells' boxes,
//! for resizing its columns and rows by their borders.

use super::context::{grid_cell, GridCell, TableFrame, TableSizes};
use super::Editor;
use crate::commands::table::{table_of, TableAt};
use crate::error::EditError;
use crate::geometry::cells::cells_on;
use std::collections::btree_map::Entry;
use std::collections::{BTreeMap, HashMap};

/// A table frame being gathered: where its first cell came, and each cell node's place.
struct Frame {
    order: usize,
    grid: HashMap<usize, GridCell>,
    gathered: TableFrame,
}

impl Frame {
    fn new(order: usize, sizes: TableSizes, t: &TableAt) -> Self {
        let grid = t
            .model
            .placements()
            .iter()
            .filter_map(|p| Some((*t.rows.get(p.row)?.1.get(p.index)?, grid_cell(p))))
            .collect();
        Self {
            order,
            grid,
            gathered: TableFrame {
                sizes,
                cells: Vec::new(),
            },
        }
    }
}

impl Editor<'_> {
    /// The frames of the body tables on `page`, in the order their first cells were placed.
    pub fn table_frames(&self, page: usize) -> Result<Vec<TableFrame>, EditError> {
        let layout = self
            .session
            .layout()
            .ok_or(EditError::Layout(cdoc_layout::LayoutError::NoBaseline))?;
        let page = layout.pages.get(page).ok_or(EditError::NoPage(page))?;
        let (doc, outline) = (&self.doc, &self.outline);
        let mut frames: BTreeMap<usize, Frame> = BTreeMap::new();
        for (order, (cell, rect)) in cells_on(doc, outline, page)?.into_iter().enumerate() {
            let row = outline.nodes[cell].parent.ok_or(EditError::Irregular)?;
            let table = outline.nodes[row].parent.ok_or(EditError::Irregular)?;
            let frame = match frames.entry(table) {
                Entry::Occupied(e) => e.into_mut(),
                Entry::Vacant(e) => {
                    let t = table_of(doc, outline, cell)?;
                    e.insert(Frame::new(order, self.sizes(&t)?, &t))
                }
            };
            if let Some(&place) = frame.grid.get(&cell) {
                frame.gathered.cells.push((place, rect));
            }
        }
        let mut out: Vec<(usize, TableFrame)> = frames
            .into_values()
            .map(|f| (f.order, f.gathered))
            .collect();
        out.sort_by_key(|(order, _)| *order);
        Ok(out.into_iter().map(|(_, f)| f).collect())
    }
}
