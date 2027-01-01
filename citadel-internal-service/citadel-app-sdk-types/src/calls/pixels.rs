//! `canvas`, minor 7: rectangles of RGBA8 pixels out of the app's own memory, put on its canvas.
//! Places and sizes are DEVICE pixels (`CanvasPixelSize` answers how many there are), unlike
//! `CanvasDraw`'s CSS pixels. What is put replaces what was there; nothing is blended.
//!
//! The call names the memory; it never carries the pixels. A host reads them once, during the
//! call, and refuses the whole call (`PixelsError::refusal`) before painting any of it.

use crate::Refused;
use alloc::vec::Vec;

/// Bytes in one RGBA8 pixel.
pub const PIXEL_BYTES: u32 = 4;
/// Rectangles an app may put during one `app_event` or `app_frame`.
pub const PIXELS_MAX_PARTS: usize = 256;
/// Pixels an app may put during one `app_event` or `app_frame`: one 8K screen (7680 x 4320).
pub const PIXELS_MAX_AREA: u32 = 33_554_432;

pub const REFUSED_PIXELS_MEMORY: &str = "pixels_memory";
pub const REFUSED_PIXELS_ROW: &str = "pixels_row";
pub const REFUSED_PIXELS_PLACE: &str = "pixels_place";
pub const LIMIT_PIXELS_PARTS: &str = "pixels_parts";
pub const LIMIT_PIXELS_AREA: &str = "pixels_area";

abi_types! {
    /// How many device pixels the canvas has. A resize empties it and may change this.
    pub struct CanvasPixelSize {}

    pub struct PixelSize {
        pub width: u32,
        pub height: u32,
        /// Device pixels for one CSS pixel (events and `CanvasDraw` are in CSS pixels).
        pub scale: f32,
    }

    /// Put these rectangles, in order: all of them, or none.
    pub struct CanvasPixels {
        pub parts: Vec<PixelPart>,
    }

    /// One rectangle: `height` rows of `width` RGBA8 pixels (not premultiplied), `row_bytes`
    /// apart, the first at address `at` of the module's memory.
    pub struct PixelPart {
        pub at: u32,
        /// The bytes from `at` the app means to be read; every row lies within them.
        pub len: u32,
        pub row_bytes: u32,
        pub x: u32,
        pub y: u32,
        pub width: u32,
        pub height: u32,
    }
}

/// Why a `CanvasPixels` is refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PixelsError {
    /// Not inside the module's memory, or the rows are not inside `len`.
    Memory,
    /// `row_bytes` is shorter than a row, or not whole pixels.
    Row,
    /// Empty, or not wholly on the canvas.
    Place,
    Parts,
    Area,
}

impl PixelsError {
    pub fn refusal(self) -> Refused {
        match self {
            Self::Memory => Refused::Policy(REFUSED_PIXELS_MEMORY.into()),
            Self::Row => Refused::Policy(REFUSED_PIXELS_ROW.into()),
            Self::Place => Refused::Policy(REFUSED_PIXELS_PLACE.into()),
            Self::Parts => Refused::Limit(LIMIT_PIXELS_PARTS.into()),
            Self::Area => Refused::Limit(LIMIT_PIXELS_AREA.into()),
        }
    }
}

/// What one `app_event` or `app_frame` has put so far.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PixelsSpent {
    pub parts: usize,
    pub area: u64,
}

impl PixelPart {
    fn check(&self, memory_bytes: u64, size: (u32, u32)) -> Result<u64, PixelsError> {
        let fits =
            |at: u32, by: u32, all: u32| by > 0 && u64::from(at) + u64::from(by) <= all.into();
        if !fits(self.x, self.width, size.0) || !fits(self.y, self.height, size.1) {
            return Err(PixelsError::Place);
        }
        let (width, height) = (u64::from(self.width), u64::from(self.height));
        let (row, apart) = (width * u64::from(PIXEL_BYTES), u64::from(self.row_bytes));
        if apart < row || !self.row_bytes.is_multiple_of(PIXEL_BYTES) {
            return Err(PixelsError::Row);
        }
        let read = apart * (height - 1) + row;
        if read > self.len.into() || u64::from(self.at) + u64::from(self.len) > memory_bytes {
            return Err(PixelsError::Memory);
        }
        Ok(width * height)
    }
}

impl CanvasPixels {
    /// The first rule a part breaks, in order, then the turn's limits; else what the turn has
    /// put with this call. `size`: the canvas in device pixels.
    pub fn check(
        &self,
        memory_bytes: u64,
        size: (u32, u32),
        spent: PixelsSpent,
    ) -> Result<PixelsSpent, PixelsError> {
        let parts = spent.parts.saturating_add(self.parts.len());
        if parts > PIXELS_MAX_PARTS {
            return Err(PixelsError::Parts);
        }
        let mut area = spent.area;
        for part in &self.parts {
            area += part.check(memory_bytes, size)?;
        }
        if area > PIXELS_MAX_AREA.into() {
            return Err(PixelsError::Area);
        }
        Ok(PixelsSpent { parts, area })
    }
}
