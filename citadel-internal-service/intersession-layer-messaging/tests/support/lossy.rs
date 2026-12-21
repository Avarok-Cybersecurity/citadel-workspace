//! A wire for `Said` that loses every data frame carrying chosen contents, as a connection that
//! keeps dying under one message would: what else is said goes through. Or every ACK it sends.

use super::numbered::Said;
use async_trait::async_trait;
use intersession_layer_messaging::testing::InMemoryNetwork;
use intersession_layer_messaging::{
    InboundFrame, NetworkError, OutboundFrame, Payload, UnderlyingSessionTransport,
};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct Lossy {
    inner: InMemoryNetwork<Said>,
    lost: Arc<Mutex<Option<Vec<u8>>>>,
    acks_lost: Arc<AtomicBool>,
}

impl Lossy {
    pub async fn join(network: &InMemoryNetwork<Said>, id: u64) -> Self {
        let inner = network.add_peer(id).await;
        let (lost, acks_lost) = (Arc::default(), Arc::default());
        Self {
            inner,
            lost,
            acks_lost,
        }
    }

    /// Every data frame carrying `what` is lost from here on.
    pub fn loses(&self, what: &[u8]) {
        *self.lost.lock().expect("lost") = Some(what.to_vec());
    }

    /// Whether every ACK it sends is lost, from here on.
    pub fn loses_acks(&self, lost: bool) {
        self.acks_lost.store(lost, Ordering::SeqCst);
    }
}

#[async_trait]
impl UnderlyingSessionTransport for Lossy {
    type Message = Said;

    async fn next_message(&self) -> Option<InboundFrame<Said>> {
        self.inner.next_message().await
    }

    async fn send_message(
        &self,
        frame: OutboundFrame<Said>,
    ) -> Result<(), NetworkError<OutboundFrame<Said>>> {
        let lost = match &frame.payload {
            Payload::Message(said) => {
                self.lost.lock().expect("lost").as_deref() == Some(said.what.as_slice())
            }
            Payload::Ack { .. } => self.acks_lost.load(Ordering::SeqCst),
            Payload::Poll { .. } => false,
        };
        if lost {
            return Ok(());
        }
        self.inner.send_message(frame).await
    }

    async fn connected_peers(&self) -> Vec<u64> {
        self.inner.connected_peers().await
    }

    fn local_id(&self) -> u64 {
        self.inner.local_id()
    }
}
