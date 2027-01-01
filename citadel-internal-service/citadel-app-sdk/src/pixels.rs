//! Moving the app's own pixels, and cutting rectangles out of them. Pure: `api/pixels.rs` puts them.

use citadel_app_sdk_types::calls::pixels::PIXEL_BYTES;
use citadel_app_sdk_types::calls::PixelPart;
use std::ops::Range;

/// One rectangle of RGBA8 pixels (not premultiplied) for the canvas.
#[derive(Clone, Copy, Debug)]
pub struct Part<'a> {
    /// From the rectangle's first pixel on.
    pub rgba: &'a [u8],
    /// Bytes from one row to the next: at least `width * 4`, and whole pixels.
    pub row_bytes: u32,
    /// Where it goes on the canvas, in device pixels.
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// A whole picture of the canvas, to cut the changed rectangles out of.
#[derive(Clone, Copy, Debug)]
pub struct Frame<'a> {
    rgba: &'a [u8],
    width: u32,
    height: u32,
    row_bytes: u32,
}

impl<'a> Frame<'a> {
    /// `None` when `rgba` is shorter than `width * height` pixels.
    pub fn new(rgba: &'a [u8], width: u32, height: u32) -> Option<Self> {
        let row_bytes = width.checked_mul(PIXEL_BYTES)?;
        let bytes = usize::try_from(row_bytes)
            .ok()?
            .checked_mul(usize::try_from(height).ok()?)?;
        (rgba.len() >= bytes).then_some(Self {
            rgba,
            width,
            height,
            row_bytes,
        })
    }

    /// The rectangle at (`x`, `y`), for the same place on the canvas; `None` when it is empty or
    /// not wholly inside the picture.
    pub fn part(&self, x: u32, y: u32, width: u32, height: u32) -> Option<Part<'a>> {
        let inside =
            |at: u32, by: u32, all: u32| by > 0 && at.checked_add(by).is_some_and(|end| end <= all);
        if !inside(x, width, self.width) || !inside(y, height, self.height) {
            return None;
        }
        let from = y as usize * self.row_bytes as usize + x as usize * PIXEL_BYTES as usize;
        let to = (y + height - 1) as usize * self.row_bytes as usize
            + (x + width) as usize * PIXEL_BYTES as usize;
        Some(Part {
            rgba: self.rgba.get(from..to)?,
            row_bytes: self.row_bytes,
            x,
            y,
            width,
            height,
        })
    }
}

/// A whole picture of the canvas that the app keeps and changes: borrow it to scroll, then draw.
#[derive(Debug)]
pub struct FrameBuf<'a> {
    rgba: &'a mut [u8],
    height: u32,
    /// One row, in bytes; `height` of them fit in `rgba`.
    row: usize,
}

impl<'a> FrameBuf<'a> {
    /// `None` when `rgba` is shorter than `width * height` pixels, as for [`Frame::new`].
    pub fn new(rgba: &'a mut [u8], width: u32, height: u32) -> Option<Self> {
        let row = Frame::new(rgba, width, height)?.row_bytes as usize;
        Some(Self { rgba, height, row })
    }

    /// Move the picture up by `rows`, as reading on does, or down when `rows` is negative, and
    /// answer which rows are left to draw. Those still hold what was there before. None are left
    /// after a scroll of zero, and all of them after one of the picture's height or more.
    #[must_use = "the rows it answers hold old pixels until they are drawn"]
    pub fn scroll(&mut self, rows: i32) -> Range<u32> {
        let by = rows.unsigned_abs();
        if by == 0 {
            return 0..0;
        }
        if by >= self.height {
            return 0..self.height;
        }
        let kept = self.height - by;
        let moved = by as usize * self.row;
        let kept_bytes = kept as usize * self.row;
        if rows > 0 {
            self.rgba.copy_within(moved..moved + kept_bytes, 0);
            kept..self.height
        } else {
            self.rgba.copy_within(..kept_bytes, moved);
            0..by
        }
    }
}

impl Part<'_> {
    /// The same on the wire: the address of the pixels, not the pixels.
    pub(crate) fn wire(&self) -> PixelPart {
        PixelPart {
            at: self.rgba.as_ptr() as usize as u32,
            len: self.rgba.len() as u32,
            row_bytes: self.row_bytes,
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_part_is_the_rows_it_names_and_nothing_after() {
        let rgba: Vec<u8> = (0..4 * 3 * 4).collect();
        let part = Frame::new(&rgba, 4, 3).unwrap().part(1, 1, 2, 2).unwrap();
        assert_eq!(part.rgba, &rgba[20..44]);
        let wire = part.wire();
        assert_eq!((wire.len, wire.row_bytes), (24, 16));
        assert_eq!((wire.x, wire.y, wire.width, wire.height), (1, 1, 2, 2));
    }

    #[test]
    fn what_is_not_wholly_inside_is_no_part() {
        let rgba = [0; 4 * 3 * 4];
        assert!(Frame::new(&rgba[1..], 4, 3).is_none());
        assert!(Frame::new(&rgba, u32::MAX, u32::MAX).is_none());
        let frame = Frame::new(&rgba, 4, 3).unwrap();
        for (x, y, w, h) in [
            (0, 0, 0, 1),
            (0, 0, 1, 0),
            (3, 0, 2, 1),
            (0, 2, 1, 2),
            (u32::MAX, 0, 2, 1),
        ] {
            assert!(frame.part(x, y, w, h).is_none(), "{x} {y} {w} {h}");
        }
    }
    const W: u32 = 3;
    const H: u32 = 5;
    /// Bytes after the picture, which no scroll may touch.
    const AFTER: usize = 7;

    /// Row `row` of a page that goes on for ever both ways, each pixel its own.
    fn row_of(row: i64) -> [u8; (W * 4) as usize] {
        std::array::from_fn(|byte| (row * 31 + byte as i64).rem_euclid(251) as u8)
    }

    /// The page as a picture that starts at `top`.
    fn drawn(top: i64) -> Vec<u8> {
        let mut rgba: Vec<u8> = (top..top + i64::from(H)).flat_map(row_of).collect();
        rgba.extend([9; AFTER]);
        rgba
    }

    /// Scrolled, and only the rows it answered drawn, the picture is the one drawn afresh.
    #[test]
    fn a_scroll_and_the_rows_it_leaves_make_the_picture_drawn_afresh() {
        for rows in [0, 1, 2, 4, 5, 6, 1000, -1, -2, -4, -5, -6, -1000] {
            let mut rgba = drawn(0);
            let left = FrameBuf::new(&mut rgba, W, H).unwrap().scroll(rows);
            assert_eq!(left.len() as u32, rows.unsigned_abs().min(H), "{rows}");
            for row in left {
                let at = (row * W * 4) as usize;
                let fresh = row_of(i64::from(rows) + i64::from(row));
                rgba[at..at + fresh.len()].copy_from_slice(&fresh);
            }
            assert_eq!(rgba, drawn(i64::from(rows)), "{rows}");
        }
    }

    /// Control: a row left undrawn shows, so the comparison above sees one that was not answered.
    #[test]
    fn a_row_that_is_not_drawn_is_seen() {
        let mut rgba = drawn(0);
        assert_eq!(FrameBuf::new(&mut rgba, W, H).unwrap().scroll(1), 4..5);
        assert_ne!(rgba, drawn(1));
    }

    #[test]
    fn a_scroll_past_every_bound_leaves_the_whole_picture_to_draw() {
        for rows in [i32::MAX, i32::MIN, 5, -5] {
            let mut rgba = drawn(0);
            let left = FrameBuf::new(&mut rgba, W, H).unwrap().scroll(rows);
            assert_eq!((left, rgba), (0..H, drawn(0)), "{rows}");
        }
        for (width, height) in [(0, 0), (0, 5), (3, 0)] {
            let mut none = FrameBuf::new(&mut [], width, height).unwrap();
            assert_eq!(none.scroll(i32::MIN), 0..height);
            let _ = none.scroll(-1);
        }
        assert!(FrameBuf::new(&mut [0; 59], W, H).is_none());
        assert!(FrameBuf::new(&mut [0; 60], u32::MAX, u32::MAX).is_none());
    }
}
