//! `canvas`, for an app that draws its own pixels: rectangles of RGBA8 out of its memory, put on
//! the canvas at device pixels. ABI minor 7 (`AppContext::has_pixels`).
//!
//! ```ignore
//! let size = pixels::size()?;
//! let frame = Frame::new(&self.rgba, size.width, size.height).expect("a picture of that size");
//! pixels::put(&changed.iter().filter_map(|r| frame.part(r.x, r.y, r.w, r.h)).collect::<Vec<_>>())?;
//! ```
//!
//! `AppEvent::Resize` empties the canvas: ask for the size again and put everything once. What
//! the pixels show is invisible to a keyboard and a screen reader until `canvas::draw` lays
//! `Region`s over it.

use crate::call_now as call;
pub use crate::pixel_parts::{Frame, FrameBuf, Part};
pub use citadel_app_sdk_types::calls::PixelSize;
use citadel_app_sdk_types::calls::{CanvasPixelSize, CanvasPixels};
use citadel_app_sdk_types::Refused;

/// The canvas in device pixels, and how many make one CSS pixel.
pub fn size() -> Result<PixelSize, Refused> {
    call(&CanvasPixelSize {})
}

/// Put `parts` on the canvas, in order, replacing what was there: all of them, or none.
pub fn put(parts: &[Part<'_>]) -> Result<(), Refused> {
    call(&CanvasPixels {
        parts: parts.iter().map(Part::wire).collect(),
    })
}
