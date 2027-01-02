//! `app_stop`: whether the app can go with nothing lost, and what it hands over when it cannot.

use crate::abi::RawAbi;
use crate::rt::{alloc_bytes, settle, Slot};
use crate::App;
use citadel_app_sdk_types::{encode, Kept, LifecycleState, StopAnswer};

/// Why an app could not say whether it can stop, or could not hand over its state. For the log.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StopError(pub String);

fn failed(why: &str) -> StopAnswer {
    StopAnswer {
        clean: false,
        failed: Some(why.into()),
        tooltip: String::new(),
        kept: None,
    }
}

/// The app's answer. It changes nothing of the app's lifecycle: `app_close` follows.
pub(crate) fn stop_with<A: App>(slot: &Slot<A>, raw: &(impl RawAbi + 'static)) -> StopAnswer {
    use LifecycleState as S;
    let Ok(mut cell) = slot.app.try_borrow_mut() else {
        return failed("the app is busy");
    };
    let (Some(app), S::Initialised | S::Running | S::Suspended) = (cell.as_mut(), slot.life.get())
    else {
        return failed("the app is not running");
    };
    let can = app.can_cleanly_stop();
    if can == Ok(true) {
        return StopAnswer {
            clean: true,
            failed: None,
            tooltip: String::new(),
            kept: None,
        };
    }
    let tooltip = app.get_suspension_tooltip();
    let state: Result<Kept, StopError> = app.suspension_state();
    settle(raw, app);
    StopAnswer {
        clean: false,
        failed: can.err().or(state.as_ref().err().cloned()).map(|e| e.0),
        tooltip,
        kept: state.ok(),
    }
}

/// The answer in a buffer of `app_alloc`'s kind: its length, then its CBOR.
pub(crate) fn handed_over(answer: &StopAnswer) -> Option<*mut u8> {
    let body = encode(answer);
    let mut bytes = (body.len() as u32).to_le_bytes().to_vec();
    bytes.extend_from_slice(&body);
    let ptr = alloc_bytes(i32::try_from(bytes.len()).ok()?)?;
    // SAFETY: `ptr` is `bytes.len()` fresh bytes, which nothing else points at.
    unsafe { core::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len()) };
    Some(ptr)
}

#[cfg(test)]
#[path = "stop_tests.rs"]
mod tests;
