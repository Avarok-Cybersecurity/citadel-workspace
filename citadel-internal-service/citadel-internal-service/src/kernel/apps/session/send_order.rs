//! What an app sends on a session leaves in the order it arrived. Every request runs in its own
//! task (kernel/mod.rs), and two tasks reach the session's link in no order at all. So a send
//! takes its place while the requests are still read one after the other, and waits there for
//! the one before it. Between two windows there is no order to keep.

use citadel_internal_service_types::InternalServiceRequest;
use parking_lot::Mutex;
use std::collections::HashMap;
use tokio::sync::oneshot::{self, error::TryRecvError};
use uuid::Uuid;

/// The window and the session.
type Line = (Uuid, u32);

#[derive(Default)]
pub(crate) struct SendOrder {
    /// The last place given in each line; closed once that send is over.
    last: Mutex<HashMap<Line, oneshot::Receiver<()>>>,
}

/// A place in the line. It ends when this is dropped.
pub(crate) struct Turn {
    before: Option<oneshot::Receiver<()>>,
    _over: Option<oneshot::Sender<()>>,
}

impl SendOrder {
    /// To be called in the order the requests arrive. Anything but a send waits for nothing.
    pub(crate) fn arrived(&self, from: Uuid, request: &InternalServiceRequest) -> Turn {
        let InternalServiceRequest::AppSessionSend { session, .. } = request else {
            return Turn {
                before: None,
                _over: None,
            };
        };
        let (over, ended) = oneshot::channel();
        let mut last = self.last.lock();
        last.retain(|_, place| place.try_recv() == Err(TryRecvError::Empty));
        Turn {
            before: last.insert((from, *session), ended),
            _over: Some(over),
        }
    }
}

impl Turn {
    /// Returns once the send before it is over; to be held until this one is.
    pub(crate) async fn comes(mut self) -> Self {
        if let Some(before) = self.before.take() {
            // Nothing is ever sent on it: it closes.
            let _closed = before.await;
        }
        self
    }
}

#[cfg(test)]
#[path = "send_order_tests.rs"]
mod tests;
