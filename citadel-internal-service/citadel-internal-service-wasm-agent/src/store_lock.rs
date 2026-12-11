//! One agent per store in the origin: the worker holds a Web Lock named for its store for as
//! long as it lives. A second tab's worker over the same store waits up to the page's bound (a
//! reloading tab lets its lock go as its old worker ends) and then refuses to start, rather than
//! run a second agent over the same accounts: two writers of one account file, two ILMs for one
//! account, two sign-ins racing for one session.
//!
//! The lock is held by a callback whose promise never settles, so it is released only when the
//! worker ends: a reload, a closed tab, a killed PWA.

use futures::future::{select, Either};
use js_sys::{Function, Object, Promise, Reflect};
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::JsFuture;

fn property(target: &JsValue, name: &str) -> Result<JsValue, String> {
    Reflect::get(target, &JsValue::from_str(name))
        .ok()
        .filter(|value| !value.is_undefined() && !value.is_null())
        .ok_or_else(|| format!("this worker has no {name}"))
}

/// `AbortSignal.timeout(ms)`.
fn timeout_signal(ms: u32) -> Result<JsValue, String> {
    let abort_signal = property(&js_sys::global(), "AbortSignal")?;
    let timeout: Function = property(&abort_signal, "timeout")?
        .dyn_into()
        .map_err(|_| "AbortSignal.timeout is not a function".to_string())?;
    timeout
        .call1(&abort_signal, &JsValue::from(ms))
        .map_err(|err| format!("AbortSignal.timeout: {err:?}"))
}

/// Whether this worker now holds `name`: `Ok(true)` held until the worker ends, `Ok(false)`
/// another holder kept it past `wait_ms`.
pub(crate) async fn hold(name: &str, wait_ms: u32) -> Result<bool, String> {
    let navigator = property(&js_sys::global(), "navigator")?;
    let locks = property(&navigator, "locks")?;
    let request: Function = property(&locks, "request")?
        .dyn_into()
        .map_err(|_| "navigator.locks.request is not a function".to_string())?;

    let signal = timeout_signal(wait_ms)?;
    let options = Object::new();
    Reflect::set(&options, &"mode".into(), &"exclusive".into())
        .and_then(|_| Reflect::set(&options, &"signal".into(), &signal))
        .map_err(|err| format!("lock options: {err:?}"))?;

    let (granted_tx, granted_rx) = futures::channel::oneshot::channel::<()>();
    let held = Closure::once_into_js(move |_lock: JsValue| -> Promise {
        let _ = granted_tx.send(());
        // Never settles: the lock is this worker's until it ends.
        Promise::new(&mut |_resolve, _reject| {})
    });
    let requested: Promise = request
        .call3(&locks, &JsValue::from_str(name), &options, &held)
        .map_err(|err| format!("navigator.locks.request: {err:?}"))?
        .dyn_into()
        .map_err(|_| "navigator.locks.request returned no promise".to_string())?;

    match select(granted_rx, JsFuture::from(requested)).await {
        Either::Left((granted, _)) => Ok(granted.is_ok()),
        // The request settled without the callback running: the signal aborted it.
        Either::Right((Err(err), _)) => {
            match property(&err, "name").ok().and_then(|n| n.as_string()) {
                Some(name) if name == "AbortError" || name == "TimeoutError" => Ok(false),
                _ => Err(format!("navigator.locks.request failed: {err:?}")),
            }
        }
        Either::Right((Ok(_), _)) => Err("the store lock was released at once".into()),
    }
}
