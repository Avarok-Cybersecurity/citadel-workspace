//! A wire a test can steer: hold everything a node says until released, refuse its data frames,
//! or stall its outbound cycle just after a data frame has left -- the moment between handing a
//! frame to the transport and recording it as sent.

use async_trait::async_trait;
use citadel_io::tokio::sync::Notify;
use intersession_layer_messaging::testing::{InMemoryNetwork, TestMessage};
use intersession_layer_messaging::{
    InboundFrame, NetworkError, OutboundFrame, Payload, UnderlyingSessionTransport,
};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Clone, Default)]
pub struct Switches {
    pub hold: Arc<AtomicBool>,
    held: Arc<Mutex<Vec<OutboundFrame<TestMessage>>>>,
    pub refuse_data: Arc<AtomicBool>,
    pub stall_after_data: Arc<AtomicBool>,
    /// The node sees no peer connected, so it sends nothing, while it still hears them.
    pub hide_peers: Arc<AtomicBool>,
    /// Notified when a data frame has left and the sender stalled.
    pub stalled: Arc<Notify>,
}

#[derive(Clone)]
pub struct Switched {
    pub inner: InMemoryNetwork<TestMessage>,
    pub switches: Switches,
    /// Who this node says it is, when not the address it listens on: a second instance of a
    /// node, live beside the one that holds the address.
    pub speaks_as: Option<usize>,
}

impl Switched {
    /// Stops holding, and sends what was held, in order, to whoever holds the addresses now.
    pub async fn release(&self) {
        self.switches.hold.store(false, Ordering::SeqCst);
        let held = std::mem::take(&mut *self.switches.held.lock().expect("held"));
        for frame in held {
            let _ = self.inner.send_message(frame).await;
        }
    }
}

#[async_trait]
impl UnderlyingSessionTransport for Switched {
    type Message = TestMessage;

    async fn next_message(&self) -> Option<InboundFrame<TestMessage>> {
        self.inner.next_message().await
    }

    async fn send_message(
        &self,
        frame: OutboundFrame<TestMessage>,
    ) -> Result<(), NetworkError<OutboundFrame<TestMessage>>> {
        let data = matches!(frame.payload, Payload::Message(_));
        let s = &self.switches;
        if data && s.refuse_data.load(Ordering::SeqCst) {
            return Err(NetworkError::ConnectionError("data refused".into()));
        }
        if s.hold.load(Ordering::SeqCst) {
            s.held.lock().expect("held").push(frame);
            return Ok(());
        }
        self.inner.send_message(frame).await?;
        if data && s.stall_after_data.load(Ordering::SeqCst) {
            s.stalled.notify_one();
            std::future::pending::<()>().await;
        }
        Ok(())
    }

    async fn connected_peers(&self) -> Vec<usize> {
        if self.switches.hide_peers.load(Ordering::SeqCst) {
            return Vec::new();
        }
        self.inner.connected_peers().await
    }

    fn local_id(&self) -> usize {
        self.speaks_as.unwrap_or_else(|| self.inner.local_id())
    }
}
