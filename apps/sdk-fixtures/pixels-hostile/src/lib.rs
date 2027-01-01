//! Asks the canvas for pixels it must not have: outside the app's memory, past its end, rows that
//! overlap or break a pixel, a place off the canvas, too many at once. Each is refused by name
//! and paints nothing. The canvas starts black, and the one put that is allowed is a green one
//! in the corner: any other colour on it is a hole.

use citadel_app_sdk::pixels;
use citadel_app_sdk::types::calls::pixels::{PIXELS_MAX_AREA, PIXELS_MAX_PARTS};
use citadel_app_sdk::types::calls::{CanvasPixels, PixelPart};
use citadel_app_sdk::types::encode;
use citadel_app_sdk::{events, export_app, App, AppContext, AppEvent, InitFailure};
use core::arch::wasm32::memory_size;
use fixture_report::{raw, reply_answer, report};

/// `CanvasPixels` in the `canvas` group.
const PUT: i32 = 4;
const SIDE: u32 = 10;

fn put(parts: Vec<PixelPart>) -> String {
    let bytes = encode(&CanvasPixels { parts });
    // SAFETY: plain integers in; the host reads `bytes` during the call.
    reply_answer(unsafe { raw::canvas(PUT, bytes.as_ptr() as usize as i32, bytes.len() as i32) })
}

struct Hostile {
    green: Vec<u8>,
    asked: bool,
}

impl Hostile {
    fn good(&self) -> PixelPart {
        PixelPart {
            at: self.green.as_ptr() as usize as u32,
            len: self.green.len() as u32,
            row_bytes: SIDE * 4,
            x: 0,
            y: 0,
            width: SIDE,
            height: SIDE,
        }
    }

    fn ask(&self) {
        let Ok(size) = pixels::size() else {
            return report("size", "refused");
        };
        let good = || self.good();
        let end = memory_size(0) as u32 * 65_536;
        let probes: [(&str, PixelPart); 9] = [
            (
                "past_memory",
                PixelPart {
                    at: end - 4,
                    ..good()
                },
            ),
            ("after_memory", PixelPart { at: end, ..good() }),
            (
                "address_wraps",
                PixelPart {
                    at: u32::MAX - 3,
                    ..good()
                },
            ),
            (
                "length_past_memory",
                PixelPart {
                    len: u32::MAX,
                    ..good()
                },
            ),
            (
                "rows_past_length",
                PixelPart {
                    row_bytes: SIDE * 4 + 4,
                    ..good()
                },
            ),
            (
                "rows_overlap",
                PixelPart {
                    row_bytes: 4,
                    ..good()
                },
            ),
            (
                "broken_pixels",
                PixelPart {
                    row_bytes: SIDE * 4 + 1,
                    ..good()
                },
            ),
            (
                "off_canvas",
                PixelPart {
                    x: size.width - SIDE + 1,
                    ..good()
                },
            ),
            (
                "place_wraps",
                PixelPart {
                    y: u32::MAX,
                    ..good()
                },
            ),
        ];
        for (name, part) in probes {
            report(name, &put(vec![good(), part]));
        }
        report(
            "too_many",
            &put(vec![good(); PIXELS_MAX_PARTS as usize + 1]),
        );
        // Every refused ask left the turn whole.
        report("the_allowed_one", &put(vec![good()]));
        report(
            "too_many_in_all",
            &put(vec![good(); PIXELS_MAX_PARTS as usize]),
        );
        self.too_much(size.width, size.height);
    }

    /// Whole canvases past the turn's area, where the canvas is large enough for the area to be
    /// passed within the parts and small enough to be held.
    fn too_much(&self, width: u32, height: u32) {
        let times = (PIXELS_MAX_AREA / (width * height) + 1) as usize;
        let len = width * height * 4;
        let mut black: Vec<u8> = Vec::new();
        if times > PIXELS_MAX_PARTS || black.try_reserve_exact(len as usize).is_err() {
            return;
        }
        black.resize(len as usize, 0);
        let whole = PixelPart {
            at: black.as_ptr() as usize as u32,
            len,
            row_bytes: width * 4,
            x: 0,
            y: 0,
            width,
            height,
        };
        report("too_much", &put(vec![whole; times]));
    }
}

impl App for Hostile {
    fn init(_ctx: AppContext) -> Result<Self, InitFailure> {
        let _ = events::request_frames(true);
        let pixels = (SIDE * SIDE) as usize;
        Ok(Self {
            green: [0, 160, 0, 255].repeat(pixels),
            asked: false,
        })
    }

    fn event(&mut self, _event: AppEvent) {}

    fn frame(&mut self, _dt_ms: u32) {
        if !std::mem::replace(&mut self.asked, true) {
            self.ask();
        }
    }

    // The ABI's lifecycle: nothing to pause, nothing to persist.
    fn suspend(&mut self, _reason: citadel_app_sdk::SuspendReason) {}

    fn resume(&mut self) {}

    fn close(
        &mut self,
        _ctx: &citadel_app_sdk::CloseContext,
        _reason: citadel_app_sdk::CloseReason,
    ) {
    }
}

export_app!(Hostile);
