//! The rig's manual clock: time moves only when a test advances it.

use super::ports::Clock;
use super::types::Millis;
use futures::future::BoxFuture;
use futures::FutureExt;
use tokio::sync::watch;

pub(super) struct ManualClock(pub(super) watch::Sender<u64>);

impl Clock for ManualClock {
    fn now(&self) -> Millis {
        Millis(*self.0.borrow())
    }

    fn sleep_until(&self, at: Millis) -> BoxFuture<'static, ()> {
        let mut rx = self.0.subscribe();
        async move {
            while *rx.borrow_and_update() < at.0 {
                if rx.changed().await.is_err() {
                    return;
                }
            }
        }
        .boxed()
    }
}
