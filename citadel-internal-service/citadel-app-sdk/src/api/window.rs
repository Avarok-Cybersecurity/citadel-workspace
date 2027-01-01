//! `window` (`window.people`): who else is in the app's window. The window keeps the list and tells
//! the app; who comes or goes afterwards arrives as `AppEvent::People`. An older host refuses a
//! module that calls this: see `AppContext::has_people`.

use crate::{call, Pending};
pub use citadel_app_sdk_types::calls::people::*;

/// Everyone else who is in the window now, people before bots, each as they came.
pub fn people() -> Pending<PeopleHere> {
    call(&WindowPeople {})
}
