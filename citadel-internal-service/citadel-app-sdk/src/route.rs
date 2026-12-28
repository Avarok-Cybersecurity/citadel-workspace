//! Where an admitted event goes: a lifecycle method, the SDK's own machinery (replies,
//! internal-HTTP frames, topic events, fan-out clocks), or the app's `event`.

use crate::abi::RawAbi;
use crate::{ihttp, pending, topic, App};
use citadel_app_sdk_types::AppEvent;

pub(crate) fn deliver<A: App>(raw: &(impl RawAbi + 'static), app: &mut A, event: AppEvent) {
    #[cfg(feature = "fs")]
    before(&event);
    match event {
        AppEvent::Suspend { reason } => app.suspend(reason),
        AppEvent::Resume => app.resume(),
        AppEvent::ReplyReady { handle } if pending::reply_ready(raw, handle) => {}
        AppEvent::Ihttp { from, frame } => {
            if let Some((from, frame)) = ihttp::route(raw, from, frame, app) {
                app.event(AppEvent::Ihttp { from, frame });
            }
        }
        AppEvent::Topic { name, event } => {
            if let Some((name, event)) = topic::route(app, name, event) {
                app.event(AppEvent::Topic { name, event });
            }
        }
        AppEvent::Frame { dt_ms } => {
            ihttp::fanout_tick(dt_ms, app);
            app.frame(dt_ms);
            #[cfg(all(feature = "fs", target_arch = "wasm32"))]
            crate::fs::tick(dt_ms);
        }
        other => app.event(other),
    }
}

/// What the `fs` feature takes from every event. The app still gets it.
#[cfg(feature = "fs")]
fn before(event: &AppEvent) {
    if !matches!(event, AppEvent::ReplyReady { .. }) {
        crate::task::turn();
    }
    #[cfg(target_arch = "wasm32")]
    if let AppEvent::StorageChanged { backend, key } = event {
        crate::fs::storage_changed(backend, key);
    }
}
