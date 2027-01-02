//! An app that needs much memory: grows to its ceiling, writes the last byte of it and reads it
//! back. The well-behaved half of `over-memory`.

use citadel_app_sdk::{export_app, App, AppContext, AppEvent, InitFailure};
use core::arch::wasm32::{memory_grow, memory_size};
use fixture_report::{code, report};

const PAGE: usize = 65_536;
/// Grown by a mebibyte at a time.
const STEP: usize = 16;

struct Roomy;

impl App for Roomy {
    fn init(_ctx: AppContext) -> Result<Self, InitFailure> {
        while memory_grow(0, STEP) != usize::MAX {}
        while memory_grow(0, 1) != usize::MAX {}
        let pages = memory_size(0);
        let last = (pages * PAGE - 1) as *mut u8;
        // SAFETY: inside the memory just grown, which the allocator does not know of.
        let kept = unsafe {
            last.write_volatile(42);
            last.read_volatile() == 42
        };
        report("pages", &pages.to_string());
        report("last_byte", if kept { "kept" } else { "lost" });
        report("one_more_page", &code(memory_grow(0, 1) as i32));
        Ok(Roomy)
    }

    fn event(&mut self, _event: AppEvent) {}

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

export_app!(Roomy);
