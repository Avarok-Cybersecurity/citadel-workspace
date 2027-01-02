//! `suspension`: what the host keeps of an app in case it ends without being asked (a crash, a
//! page that goes, no answer in time). See [`crate::App::suspension_state`] for the ordinary end.

use crate::{call, Pending};
use citadel_app_sdk_types::suspension::KeepState;
pub use citadel_app_sdk_types::suspension::{Kept, Suspension, KEPT_MAX_BYTES};

/// Keep `kept` in place of what was kept before. At most [`KEPT_MAX_BYTES`].
pub fn keep(kept: Kept) -> Pending<()> {
    call(&KeepState { kept })
}
