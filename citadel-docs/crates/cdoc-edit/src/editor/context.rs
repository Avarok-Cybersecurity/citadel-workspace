//! What is at the selection, for a context menu: the link around the caret, the image selected
//! or beside the caret, and the caret's table cell; and the frames of the tables on a page,
//! for resizing their columns and rows by their borders.

use super::Editor;
use crate::commands::table::{cell_at, table_of, TableAt};
use crate::commands::{image_in, link_around};
use crate::error::EditError;
use crate::position::Position;
use cdoc_crdt::AtomKind;
use cdoc_layout::Rect;
use cdoc_model::{ContentId, ImageCrop, InlineContent, Length, Placement, RowHeight};

/// What is at the selection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditContext {
    /// The target of the link around the caret or at the selection's start.
    pub link: Option<String>,
    /// The selected image, or the one beside a caret.
    pub image: Option<ImageContext>,
    /// The caret's table cell.
    pub table: Option<TableContext>,
}

/// An image at the selection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageContext {
    /// The gap before it.
    pub from: Position,
    /// The gap after it.
    pub to: Position,
    /// Its bytes' content id.
    pub content_id: ContentId,
    /// Its alternative text.
    pub alt: Option<String>,
    /// Display width.
    pub width: Length,
    /// Display height.
    pub height: Length,
    /// The part of the picture shown; `None` for all of it.
    pub crop: Option<ImageCrop>,
    /// The selection is exactly this image.
    pub selected: bool,
}

/// The caret's cell and its table.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TableContext {
    /// The cell's first grid row and column, and the grid rows and columns it spans.
    pub cell: GridCell,
    /// The table's grid rows and columns.
    pub rows: u32,
    /// Grid columns.
    pub cols: u32,
    /// The anchor's and the head's cells differ, in one table: they can be merged.
    pub can_merge: bool,
    /// The grid's column widths and each row's height rule.
    pub sizes: TableSizes,
}

/// A cell's place on its table's grid.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GridCell {
    /// First row.
    pub row: u32,
    /// First column.
    pub col: u32,
    /// Rows spanned.
    pub row_span: u32,
    /// Columns spanned.
    pub col_span: u32,
}

/// A table's sizes as its model holds them, and a position in it for `SetColumnWidths` and
/// `SetRowHeight`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TableSizes {
    /// A position in the table.
    pub at: Position,
    /// The grid's column widths.
    pub column_widths: Vec<Length>,
    /// Each row's height rule.
    pub row_heights: Vec<Option<RowHeight>>,
}

/// A table on a page: its sizes and its cells' boxes there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TableFrame {
    /// The table's sizes.
    pub sizes: TableSizes,
    /// Its cells on the page, each with its place on the grid.
    pub cells: Vec<(GridCell, Rect)>,
}

pub(super) fn n32(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

pub(super) fn grid_cell(p: &Placement<'_>) -> GridCell {
    GridCell {
        row: n32(p.row),
        col: n32(p.col),
        row_span: n32(p.row_span),
        col_span: n32(p.col_span),
    }
}

impl Editor<'_> {
    pub(super) fn sizes(&self, t: &TableAt) -> Result<TableSizes, EditError> {
        let nodes = &self.outline.nodes;
        let first = t
            .rows
            .iter()
            .flat_map(|(_, cells)| cells)
            .map(|&c| c + 1)
            .find(|&p| nodes.get(p).is_some_and(|n| n.kind == AtomKind::Paragraph))
            .ok_or(EditError::Irregular)?;
        Ok(TableSizes {
            at: Position::after(nodes[first].id),
            column_widths: t.model.column_widths.clone(),
            row_heights: t.model.rows.iter().map(|r| r.height).collect(),
        })
    }

    /// What is at the selection: for a context menu.
    pub fn context(&self) -> Result<EditContext, EditError> {
        let doc = &self.doc;
        let range = self.selection.range(doc)?;
        let link = match link_around(doc, &self.outline, range.start) {
            Ok(found) => found.map(|(_, l)| l.href),
            Err(EditError::NotApplicable(_) | EditError::Unplaced) => None,
            Err(e) => return Err(e),
        };
        let beside = [
            range.clone(),
            range.start..range.start + 1,
            range.start.saturating_sub(1)..range.start,
        ];
        let mut image = None;
        for (k, r) in beside
            .iter()
            .enumerate()
            .take(if range.is_empty() { 3 } else { 1 })
        {
            if let Some(found) = image_in(doc, r)? {
                image = Some((r.clone(), found, k == 0));
                break;
            }
        }
        let image = match image {
            Some((r, inline, selected)) => {
                let InlineContent::Image(i) = inline.content else {
                    return Err(EditError::Irregular);
                };
                let at = |g| Position::at(doc, g).ok_or(EditError::UnknownPosition);
                Some(ImageContext {
                    from: at(r.start)?,
                    to: at(r.end)?,
                    content_id: i.content_id,
                    alt: i.alt,
                    width: i.width,
                    height: i.height,
                    crop: i.crop,
                    selected,
                })
            }
            None => None,
        };
        Ok(EditContext {
            link,
            image,
            table: self.table_context()?,
        })
    }

    fn table_context(&self) -> Result<Option<TableContext>, EditError> {
        let (doc, outline) = (&self.doc, &self.outline);
        let head = self.selection.head.index(doc)?;
        let Ok(cell) = cell_at(doc, outline, head) else {
            return Ok(None);
        };
        let Ok(t) = table_of(doc, outline, cell) else {
            return Ok(None);
        };
        let places = t.model.placements();
        let Some(here) = places.iter().find(|p| (p.row, p.index) == t.caret) else {
            return Ok(None);
        };
        let anchor = cell_at(doc, outline, self.selection.anchor.index(doc)?).ok();
        let can_merge = anchor.is_some_and(|a| {
            a != cell && table_of(doc, outline, a).is_ok_and(|other| other.table == t.table)
        });
        Ok(Some(TableContext {
            cell: grid_cell(here),
            rows: n32(t.model.rows.len()),
            cols: n32(t.model.column_widths.len()),
            can_merge,
            sizes: self.sizes(&t)?,
        }))
    }
}
