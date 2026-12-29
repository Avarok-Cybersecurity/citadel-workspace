//! For the heal tests: a kernel that shows the test each step of its session's heal
//! (`NodeResult::LinkHeal`) and otherwise behaves as the kernel it wraps.

use citadel_io::tokio;
use citadel_io::tokio::sync::mpsc::UnboundedSender;
use citadel_io::tokio::sync::Notify;
use citadel_sdk::prelude::*;
use citadel_sdk::test_common::ManualClock;
use std::time::Duration;

/// A kernel that shows its heal steps to the test and hands everything to `inner`.
pub struct Observed<K> {
    pub inner: K,
    pub steps: UnboundedSender<LinkHealEvent>,
}

#[async_trait]
impl<K: NetKernel<StackedRatchet>> NetKernel<StackedRatchet> for Observed<K> {
    fn load_remote(&mut self, remote: NodeRemote<StackedRatchet>) -> Result<(), NetworkError> {
        self.inner.load_remote(remote)
    }

    async fn on_start(&self) -> Result<(), NetworkError> {
        self.inner.on_start().await
    }

    async fn on_node_event_received(
        &self,
        message: NodeResult<StackedRatchet>,
    ) -> Result<(), NetworkError> {
        if let NodeResult::LinkHeal(event) = &message {
            self.steps
                .send(event.clone())
                .expect("the test stopped listening");
        }
        self.inner.on_node_event_received(message).await
    }

    async fn on_stop(&mut self) -> Result<(), NetworkError> {
        self.inner.on_stop().await
    }
}

/// Moves the server's clock past the grace until the server's application ends.
///
/// The server's grace starts when it notices the cut (it reads its clock then), and the
/// client's first attempt can fail before that, since the proxy refuses it at once. A single
/// advance made before the hold began is not crossed by the deadline set after it, and the
/// server then held the session for ever (merge queue, job 148974841633). So the clock is
/// moved again, a grace at a time, until the server has let the session go.
pub async fn server_lets_go(server_clock: &ManualClock, grace: Duration, server_ended: &Notify) {
    let mut ended = std::pin::pin!(server_ended.notified());
    for _ in 0..150 {
        server_clock.advance(grace + Duration::from_secs(1));
        let wait = tokio::time::timeout(Duration::from_millis(200), ended.as_mut());
        if wait.await.is_ok() {
            return;
        }
    }
    panic!("the server never let the session go, however far its clock moved");
}
