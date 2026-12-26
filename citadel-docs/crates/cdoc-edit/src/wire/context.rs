//! The context record (what is at the selection, for a context menu) and the table frames
//! record (the body tables on one page, for resizing by their borders).
//!
//! ```text
//! context := "CDX" 0x02 link:opt<str> image:opt<image> table:opt<table>
//! image   := from:position to:position content_id:str alt:opt<str> width:pt height:pt
//!            crop:opt<crop> selected:bool
//! crop    := left:uv top:uv right:uv bottom:uv (hundred-thousandths of the picture)
//! table   := cell rows:uv cols:uv can_merge:bool sizes
//! cell    := row:uv col:uv row_span:uv col_span:uv
//! sizes   := at:position count:uv width:pt{count} rows:uv row_height{rows}
//! frames  := "CDF" 0x01 count:uv (sizes cells:uv (cell rect){cells}){count}
//! opt<T>  := 0 | 1 T
//! ```

use super::tables::{read_row_height, row_height};
use super::{Reader, Writer};
use crate::editor::{EditContext, GridCell, ImageContext, TableContext, TableFrame, TableSizes};
use cdoc_crdt::DecodeError;
use cdoc_model::{ContentId, Length};

const CONTEXT: &[u8; 4] = b"CDX\x02";
const FRAMES: &[u8; 4] = b"CDF\x01";

pub(super) fn opt<T>(w: &mut Writer, v: Option<&T>, put: impl FnOnce(&mut Writer, &T)) {
    match v {
        None => w.u8(0),
        Some(v) => {
            w.u8(1);
            put(w, v);
        }
    }
}

pub(super) fn read_opt<'a, T>(
    r: &mut Reader<'a>,
    get: impl FnOnce(&mut Reader<'a>) -> Result<T, DecodeError>,
) -> Result<Option<T>, DecodeError> {
    match r.u8()? {
        0 => Ok(None),
        1 => get(r).map(Some),
        tag => Err(DecodeError::BadTag {
            what: "option",
            tag,
        }),
    }
}

fn u32_of(r: &mut Reader<'_>) -> Result<u32, DecodeError> {
    u32::try_from(r.uvar()?).map_err(|_| DecodeError::OutOfRange("grid index"))
}

fn cell(w: &mut Writer, c: GridCell) {
    for v in [c.row, c.col, c.row_span, c.col_span] {
        w.uvar(u64::from(v));
    }
}

fn read_cell(r: &mut Reader<'_>) -> Result<GridCell, DecodeError> {
    Ok(GridCell {
        row: u32_of(r)?,
        col: u32_of(r)?,
        row_span: u32_of(r)?,
        col_span: u32_of(r)?,
    })
}

fn sizes(w: &mut Writer, s: &TableSizes) {
    w.position(s.at);
    w.usize(s.column_widths.len());
    for l in &s.column_widths {
        w.ivar(i64::from(l.0));
    }
    w.usize(s.row_heights.len());
    for h in &s.row_heights {
        row_height(w, *h);
    }
}

fn read_sizes(r: &mut Reader<'_>) -> Result<TableSizes, DecodeError> {
    let at = r.position()?;
    let n = r.usize()?;
    let column_widths = (0..n)
        .map(|_| Ok(Length(r.pt()?)))
        .collect::<Result<_, _>>()?;
    let n = r.usize()?;
    let row_heights = (0..n)
        .map(|_| read_row_height(r))
        .collect::<Result<_, _>>()?;
    Ok(TableSizes {
        at,
        column_widths,
        row_heights,
    })
}

/// The binary form of [`EditContext`].
#[must_use]
pub fn encode_context(c: &EditContext) -> Vec<u8> {
    let mut w = Writer::new();
    w.raw(CONTEXT);
    opt(&mut w, c.link.as_ref(), |w, l| w.str(l));
    opt(&mut w, c.image.as_ref(), |w, i| {
        w.position(i.from);
        w.position(i.to);
        w.str(i.content_id.as_str());
        opt(w, i.alt.as_ref(), |w, a| w.str(a));
        w.ivar(i64::from(i.width.0));
        w.ivar(i64::from(i.height.0));
        super::image::crop(w, i.crop.as_ref());
        w.u8(u8::from(i.selected));
    });
    opt(&mut w, c.table.as_ref(), |w, t| {
        cell(w, t.cell);
        w.uvar(u64::from(t.rows));
        w.uvar(u64::from(t.cols));
        w.u8(u8::from(t.can_merge));
        sizes(w, &t.sizes);
    });
    w.finish()
}

/// Reads [`encode_context`]'s output.
pub fn decode_context(bytes: &[u8]) -> Result<EditContext, DecodeError> {
    let mut r = Reader::new(bytes);
    if r.take(4)? != CONTEXT {
        return Err(DecodeError::BadMagic);
    }
    let link = read_opt(&mut r, |r| Ok(r.str()?.to_owned()))?;
    let image = read_opt(&mut r, |r| {
        Ok(ImageContext {
            from: r.position()?,
            to: r.position()?,
            content_id: ContentId::new(r.str()?),
            alt: read_opt(r, |r| Ok(r.str()?.to_owned()))?,
            width: Length(r.pt()?),
            height: Length(r.pt()?),
            crop: super::image::read_crop(r)?,
            selected: r.u8()? != 0,
        })
    })?;
    let table = read_opt(&mut r, |r| {
        Ok(TableContext {
            cell: read_cell(r)?,
            rows: u32_of(r)?,
            cols: u32_of(r)?,
            can_merge: r.u8()? != 0,
            sizes: read_sizes(r)?,
        })
    })?;
    r.finish()?;
    Ok(EditContext { link, image, table })
}

/// The binary form of one page's [`TableFrame`]s.
#[must_use]
pub fn encode_frames(frames: &[TableFrame]) -> Vec<u8> {
    let mut w = Writer::new();
    w.raw(FRAMES);
    w.usize(frames.len());
    for f in frames {
        sizes(&mut w, &f.sizes);
        w.usize(f.cells.len());
        for &(c, rect) in &f.cells {
            cell(&mut w, c);
            w.rect(rect);
        }
    }
    w.finish()
}

/// Reads [`encode_frames`]'s output.
pub fn decode_frames(bytes: &[u8]) -> Result<Vec<TableFrame>, DecodeError> {
    let mut r = Reader::new(bytes);
    if r.take(4)? != FRAMES {
        return Err(DecodeError::BadMagic);
    }
    let n = r.usize()?;
    let mut frames = Vec::new();
    for _ in 0..n {
        let sizes = read_sizes(&mut r)?;
        let k = r.usize()?;
        let cells = (0..k)
            .map(|_| Ok((read_cell(&mut r)?, super::result::rect(&mut r)?)))
            .collect::<Result<_, DecodeError>>()?;
        frames.push(TableFrame { sizes, cells });
    }
    r.finish()?;
    Ok(frames)
}
