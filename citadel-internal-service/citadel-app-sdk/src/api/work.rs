//! `work`: what became of the units of work the app hands to other computers, for the person's
//! Task Manager. When the person takes some back they arrive as `AppEvent::WorkStop`: give up
//! waiting for those, do them yourself, and report them `Here`. An older host refuses the call:
//! see `AppContext::has_work`.

use crate::{call, Pending};
pub use citadel_app_sdk_types::calls::work::*;

pub fn report(units: Vec<WorkUnit>) -> Pending<()> {
    call(&ReportWork { units })
}
