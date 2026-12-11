//! The test kernels: a client that hands its remote to the test, and a server that joins two
//! sessions end to end.

use citadel_sdk::prelude::*;
use futures::StreamExt;
use std::future::Future;
use std::sync::Mutex;

/// A client kernel that hands its remote to `run` once the node is up.
pub(super) struct RemoteKernel<F> {
    remote: Option<NodeRemote<StackedRatchet>>,
    run: Mutex<Option<F>>,
}

impl<F> RemoteKernel<F> {
    pub(super) fn new(run: F) -> Self {
        Self {
            remote: None,
            run: Mutex::new(Some(run)),
        }
    }
}

#[async_trait]
impl<F, Fut> NetKernel<StackedRatchet> for RemoteKernel<F>
where
    F: FnOnce(NodeRemote<StackedRatchet>) -> Fut + Send,
    Fut: Future<Output = Result<(), NetworkError>> + Send,
{
    fn load_remote(&mut self, remote: NodeRemote<StackedRatchet>) -> Result<(), NetworkError> {
        self.remote = Some(remote);
        Ok(())
    }
    async fn on_start(&self) -> Result<(), NetworkError> {
        let run = self
            .run
            .lock()
            .unwrap()
            .take()
            .expect("the node starts once");
        run(self.remote.clone().expect("loaded before start")).await
    }
    async fn on_node_event_received(
        &self,
        _: NodeResult<StackedRatchet>,
    ) -> Result<(), NetworkError> {
        Ok(())
    }
    async fn on_stop(&mut self) -> Result<(), NetworkError> {
        Ok(())
    }
}

/// A server that joins the first two sessions to sign in: what one sends, the other receives.
#[derive(Default)]
pub struct PairKernel(Mutex<Option<PeerChannel<StackedRatchet>>>);

#[async_trait]
impl NetKernel<StackedRatchet> for PairKernel {
    fn load_remote(&mut self, _: NodeRemote<StackedRatchet>) -> Result<(), NetworkError> {
        Ok(())
    }
    async fn on_start(&self) -> Result<(), NetworkError> {
        Ok(())
    }
    async fn on_node_event_received(
        &self,
        event: NodeResult<StackedRatchet>,
    ) -> Result<(), NetworkError> {
        let NodeResult::ConnectSuccess(success) = event else {
            return Ok(());
        };
        let first = self.0.lock().unwrap().take();
        let Some(first) = first else {
            *self.0.lock().unwrap() = Some(*success.channel);
            return Ok(());
        };
        let (a_tx, a_rx) = first.split();
        let (b_tx, b_rx) = (*success.channel).split();
        tokio::spawn(relay(a_rx, b_tx));
        tokio::spawn(relay(b_rx, a_tx));
        Ok(())
    }
    async fn on_stop(&mut self) -> Result<(), NetworkError> {
        Ok(())
    }
}

async fn relay(
    mut from: PeerChannelRecvHalf<StackedRatchet>,
    mut to: PeerChannelSendHalf<StackedRatchet>,
) {
    while let Some(frame) = from.next().await {
        if to.send(frame.as_ref().to_vec()).await.is_err() {
            return;
        }
    }
}
