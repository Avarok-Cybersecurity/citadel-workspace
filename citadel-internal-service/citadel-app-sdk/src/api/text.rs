//! `text` (`ui.text`): a field of plain text the page draws in the app's place. What the person
//! does arrives as `AppEvent::Text`. An older host refuses a module that calls this: see
//! `AppContext::has_text`.

use crate::{call, Pending};
pub use citadel_app_sdk_types::calls::text::*;

/// Show `field`; the reply holds what was typed in it before and never saved, if anything was.
pub fn show(field: TextShow) -> Pending<TextShown> {
    call(&field)
}

/// What the field holds now.
pub fn read() -> Pending<TextValue> {
    call(&TextRead {})
}

/// Say whether the text is saved.
pub fn mark(state: TextState) -> Pending<()> {
    call(&TextMark { state })
}

/// Back to the app's canvas.
pub fn hide() -> Pending<()> {
    call(&TextHide {})
}
