//! SPIKE guest: a calendar app compiled to wasm32-unknown-unknown with NO imports at all. It can
//! only hand bytes back through its own exports; the host owns the page, the DOM and the GPU.
//!
//! Exports: `cal_in(len) -> ptr` (a buffer the host writes an action into), `cal_init(y, m, d)`
//! and `cal_act(len)`, each returning the length of the frame at `cal_out()` (0: no frame).

pub mod civil;
pub mod model;

#[cfg(test)]
mod tests;

#[cfg(target_arch = "wasm32")]
mod ffi {
    use crate::model::Calendar;
    use std::cell::RefCell;
    use ui_tree::{decode, encode, UiAction};

    /// An action is a key, an action name and a short value: 4 KiB is ample.
    const MAX_IN: u32 = 4096;

    thread_local! {
        static APP: RefCell<Option<Calendar>> = const { RefCell::new(None) };
        static IN: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
        static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    fn publish(frame: Option<ui_tree::UiFrame>) -> u32 {
        let bytes = frame.and_then(|f| encode(&f)).unwrap_or_default();
        let len = bytes.len() as u32;
        OUT.with(|o| *o.borrow_mut() = bytes);
        len
    }

    #[no_mangle]
    pub extern "C" fn cal_in(len: u32) -> *mut u8 {
        IN.with(|b| {
            let mut b = b.borrow_mut();
            *b = vec![0; len.min(MAX_IN) as usize];
            b.as_mut_ptr()
        })
    }

    #[no_mangle]
    pub extern "C" fn cal_out() -> *const u8 {
        OUT.with(|o| o.borrow().as_ptr())
    }

    #[no_mangle]
    pub extern "C" fn cal_init(year: i32, month: u32, day: u32) -> u32 {
        if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
            return 0;
        }
        let mut cal = Calendar::new(year, month, day);
        let len = publish(Some(cal.full()));
        APP.with(|a| *a.borrow_mut() = Some(cal));
        len
    }

    #[no_mangle]
    pub extern "C" fn cal_act(len: u32) -> u32 {
        let action: Option<UiAction> = IN.with(|b| {
            b.borrow()
                .get(..len as usize)
                .and_then(|bytes| decode(bytes).ok())
        });
        let frame = action.and_then(|a| APP.with(|app| app.borrow_mut().as_mut()?.act(&a)));
        publish(frame)
    }
}
