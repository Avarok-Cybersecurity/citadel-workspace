//! An app that draws its own pixels: a picture the size of the canvas in device pixels, four
//! colours in four quarters, put whole once and after every resize; then one black square put on
//! its own, the rest of the canvas left as it was. Every later frame puts the whole picture
//! again once the app was clicked, which is what a full repaint costs.

use citadel_app_sdk::pixels::{self, Frame};
use citadel_app_sdk::types::calls::EventKind;
use citadel_app_sdk::{events, export_app, App, AppContext, AppEvent, InitFailure, Refused};
use fixture_report::{answer, report};

/// The quarters, from the top left across: red, green, blue, white.
const QUARTERS: [[u8; 4]; 4] = [
    [255, 0, 0, 255],
    [0, 160, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 255, 255],
];
/// The square's place and side, in device pixels.
const SQUARE: u32 = 20;

struct Pixels {
    rgba: Vec<u8>,
    width: u32,
    height: u32,
    shown: bool,
    squared: bool,
    always: bool,
}

impl Pixels {
    fn paint(&mut self) -> Result<(), Refused> {
        let size = pixels::size()?;
        report(
            "size",
            &format!("{}x{}@{}", size.width, size.height, size.scale),
        );
        (self.width, self.height) = (size.width, size.height);
        let (left, top) = (size.width.div_ceil(2), size.height.div_ceil(2));
        let row = |at: usize| {
            let (a, b) = (QUARTERS[at], QUARTERS[at + 1]);
            [
                a.repeat(left as usize),
                b.repeat((size.width - left) as usize),
            ]
            .concat()
        };
        self.rgba = row(0).repeat(top as usize);
        self.rgba
            .extend(row(2).repeat((size.height - top) as usize));
        self.put(0, 0, self.width, self.height)
    }

    fn square(&mut self) -> Result<(), Refused> {
        for y in SQUARE..2 * SQUARE {
            for x in SQUARE..2 * SQUARE {
                let at = (y * self.width + x) as usize * 4;
                self.rgba[at..at + 4].copy_from_slice(&[0, 0, 0, 255]);
            }
        }
        self.put(SQUARE, SQUARE, SQUARE, SQUARE)
    }

    fn put(&self, x: u32, y: u32, w: u32, h: u32) -> Result<(), Refused> {
        let frame = Frame::new(&self.rgba, self.width, self.height);
        let part = frame.and_then(|f| f.part(x, y, w, h));
        pixels::put(&[part.expect("a rectangle of the picture")])
    }
}

impl App for Pixels {
    fn init(ctx: AppContext) -> Result<Self, InitFailure> {
        report("has_pixels", &ctx.has_pixels().to_string());
        let _ = events::subscribe(vec![EventKind::Pointer]);
        let _ = events::request_frames(true);
        Ok(Self {
            rgba: Vec::new(),
            width: 0,
            height: 0,
            shown: false,
            squared: false,
            always: false,
        })
    }

    fn event(&mut self, event: AppEvent) {
        match event {
            AppEvent::Resize { .. } => (self.shown, self.squared) = (false, false),
            AppEvent::Pointer(_) => self.always = true,
            _ => {}
        }
    }

    fn frame(&mut self, _dt_ms: u32) {
        if !self.shown {
            self.shown = true;
            report("whole", &answer(&self.paint()));
        } else if !self.squared {
            self.squared = true;
            report("square", &answer(&self.square()));
        } else if self.always {
            report("again", &answer(&self.put(0, 0, self.width, self.height)));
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

export_app!(Pixels);
