//! Which part of an image's pixels an inline image shows: a crop from each edge, in
//! hundred-thousandths of the source (DOCX's `a:srcRect` unit, so a crop round-trips exactly).
//! The image's display size is the size of what is left: cropping keeps the scale, so the box
//! shrinks with the crop and the uncropped picture is that box scaled back out.

use crate::units::Length;
use serde::{Deserialize, Serialize};

/// The whole of an edge-to-edge extent, in crop units.
pub const CROP_WHOLE: u32 = 100_000;

/// A crop from each edge of the source image, each in hundred-thousandths of it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageCrop {
    /// From the left edge.
    pub left: u32,
    /// From the top edge.
    pub top: u32,
    /// From the right edge.
    pub right: u32,
    /// From the bottom edge.
    pub bottom: u32,
}

/// Where the uncropped picture is drawn, relative to the cropped box's top-left: its offset
/// (at or left of and above the box) and its size.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Uncropped {
    /// Horizontal offset, never positive.
    pub dx: i64,
    /// Vertical offset, never positive.
    pub dy: i64,
    /// The uncropped width.
    pub width: i64,
    /// The uncropped height.
    pub height: i64,
}

impl ImageCrop {
    /// Something is left of the picture on both axes.
    #[must_use]
    pub const fn is_valid(&self) -> bool {
        (self.left as u64 + self.right as u64) < CROP_WHOLE as u64
            && (self.top as u64 + self.bottom as u64) < CROP_WHOLE as u64
    }

    /// Nothing is cropped.
    #[must_use]
    pub const fn is_none(&self) -> bool {
        self.left == 0 && self.top == 0 && self.right == 0 && self.bottom == 0
    }

    /// The share of the source's width that is shown, in crop units.
    const fn kept_x(&self) -> i64 {
        CROP_WHOLE as i64 - self.left as i64 - self.right as i64
    }

    /// The share of the source's height that is shown, in crop units.
    const fn kept_y(&self) -> i64 {
        CROP_WHOLE as i64 - self.top as i64 - self.bottom as i64
    }

    /// The uncropped picture for a box of `width` × `height`; `None` for an invalid crop.
    #[must_use]
    pub fn uncropped(&self, width: Length, height: Length) -> Option<Uncropped> {
        if !self.is_valid() {
            return None;
        }
        let whole = i64::from(CROP_WHOLE);
        let full_w = i64::from(width.0) * whole / self.kept_x();
        let full_h = i64::from(height.0) * whole / self.kept_y();
        Some(Uncropped {
            dx: -(full_w * i64::from(self.left) / whole),
            dy: -(full_h * i64::from(self.top) / whole),
            width: full_w,
            height: full_h,
        })
    }

    /// The box `width` × `height` cropped by `self` becomes under `next` at the same scale;
    /// `None` when either crop is invalid or a side would vanish or overflow.
    #[must_use]
    pub fn recrop(&self, next: &Self, width: Length, height: Length) -> Option<(Length, Length)> {
        if !self.is_valid() || !next.is_valid() {
            return None;
        }
        let side = |v: i32, now: i64, then: i64| {
            let scaled = i64::from(v) * then / now;
            i32::try_from(scaled).ok().filter(|s| *s > 0).map(Length)
        };
        Some((
            side(width.0, self.kept_x(), next.kept_x())?,
            side(height.0, self.kept_y(), next.kept_y())?,
        ))
    }
}
