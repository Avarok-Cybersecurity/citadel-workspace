//! `menus`: the title and the menus of the window the app is in (`AppContext::has_suspension`'s
//! minor). The desktop draws them; a chosen row arrives as `AppEvent::MenuChosen`. A list over a
//! bound is refused whole and the last one taken stays.

use crate::{call, Pending};
pub use citadel_app_sdk_types::calls::menus::*;

/// `title`: what is open in the window; null where the app's own name says it.
pub fn set(title: Option<String>, menus: Vec<Menu>) -> Pending<()> {
    call(&SetMenus { title, menus })
}
