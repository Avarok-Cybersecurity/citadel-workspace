//! Cutting rectangles out of the app's own pixels. Pure: `api/pixels.rs` puts them.

use citadel_app_sdk_types::calls::pixels::PIXEL_BYTES;
use citadel_app_sdk_types::calls::PixelPart;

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
}
