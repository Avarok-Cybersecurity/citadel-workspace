//! A window handed to a test as channels, keeping what arrived before the hand-over.
//!
//! The agent does not order a session's notifications after the answer to the request that
//! opened it: a group the server restores at sign-in can replay what it held for the device
//! before `ConnectSuccess` is sent. A window waiting for that answer must keep them, as a page
//! does, rather than pass over them.

use crate::bridge_to_test;
use crate::pq_window::Window;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

impl Window {
    /// The window as `bridge_to_test` channels; the receiver first yields what the window held.
    pub fn bridge(
        self,
    ) -> (
        UnboundedSender<InternalServiceRequest>,
        UnboundedReceiver<InternalServiceResponse>,
    ) {
        let (to_agent, mut from_agent) = bridge_to_test(self.sink, self.stream);
        let (tx, rx) = unbounded_channel();
        for response in self.held {
            let _ = tx.send(response);
        }
        tokio::spawn(async move {
            while let Some(response) = from_agent.recv().await {
                if tx.send(response).is_err() {
                    break;
                }
            }
        });
        (to_agent, rx)
    }
}
