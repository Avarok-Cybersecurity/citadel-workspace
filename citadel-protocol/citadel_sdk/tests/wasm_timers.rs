//! A short browser timer fires on time while a longer one is pending.
//!
//! wasmtimer 0.4.3 never cleared a superseded `setTimeout`: each sleep left one armed for the
//! longest pending deadline, and once about twenty were outstanding the driver stopped arming the
//! next deadline at all. A short sleep then waited for the long one — the 1.5 s sleep in
//! `wasm_p2p_connect` took 15 s, and a direct-path probe waited behind a 15 s timer until the
//! test's 20 s deadline killed it (job 153595583684). This runs under Node, outside the
//! Docker job that caught it.

#![cfg(target_family = "wasm")]

use std::time::Duration;

use wasm_bindgen_test::*;

const LONG: Duration = Duration::from_secs(5);
const SHORT: Duration = Duration::from_millis(5);
/// Enough sequential sleeps to pass the old driver's twenty outstanding timeouts twice over.
const SHORT_SLEEPS: u32 = 40;

#[wasm_bindgen_test]
async fn short_sleeps_are_not_held_behind_a_pending_long_one() {
    let mut long = Box::pin(citadel_io::time::sleep(LONG));
    assert!(futures::poll!(long.as_mut()).is_pending());

    let started = js_sys::Date::now();
    for _ in 0..SHORT_SLEEPS {
        citadel_io::time::sleep(SHORT).await;
    }
    let elapsed = Duration::from_secs_f64((js_sys::Date::now() - started) / 1000.0);

    // Test bound: 40 × 5 ms is 200 ms; half the long sleep leaves room for a loaded runner and
    // still fails if any one of them waited for the long deadline.
    assert!(
        elapsed < LONG / 2,
        "{SHORT_SLEEPS} sleeps of {SHORT:?} took {elapsed:?} while a {LONG:?} sleep was pending"
    );
    drop(long);
}
