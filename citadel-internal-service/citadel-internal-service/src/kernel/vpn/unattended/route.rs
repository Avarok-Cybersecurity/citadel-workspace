//! The unattended account's own connection to the agent: requests go through the same handlers a
//! window's do, and the session's notifications come back on it.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::Ratchet;
use std::collections::VecDeque;
use std::time::Duration;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
use uuid::Uuid;

use crate::kernel::requests::handle_request;
use crate::kernel::CitadelWorkspaceService;

pub(super) struct Route<T: IOInterface + Sync, R: Ratchet> {
    this: CitadelWorkspaceService<T, R>,
    id: Uuid,
    rx: UnboundedReceiver<InternalServiceResponse>,
    /// What arrived while an answer was awaited, in order.
    held: VecDeque<InternalServiceResponse>,
}

impl<T: IOInterface + Sync, R: Ratchet> Route<T, R> {
    pub(super) fn open(this: &CitadelWorkspaceService<T, R>) -> Self {
        let (tx, rx) = unbounded_channel();
        let id = Uuid::new_v4();
        let _ = this.tx_to_localhost_clients.write().insert(id, tx);
        Self {
            this: this.clone(),
            id,
            rx,
            held: VecDeque::new(),
        }
    }

    /// Sends `request` and waits up to `within` for its answer: the first response carrying its
    /// request id. What arrives meanwhile is kept, in order, for [`Self::next`].
    pub(super) async fn ask(
        &mut self,
        request: InternalServiceRequest,
        within: Duration,
    ) -> Option<InternalServiceResponse> {
        let id = *request.request_id()?;
        let answers = |response: &InternalServiceResponse| response.request_id() == Some(&id);
        if let Some(handled) = handle_request(&self.this, self.id, request).await {
            if answers(&handled.response) {
                return Some(handled.response);
            }
            self.held.push_back(handled.response);
        }
        let deadline = tokio::time::Instant::now() + within;
        loop {
            let next = tokio::time::timeout_at(deadline, self.rx.recv())
                .await
                .ok()??;
            if answers(&next) {
                return Some(next);
            }
            self.held.push_back(next);
        }
    }

    /// Sends `request`, answered or not; its answer, if any, arrives as a notification.
    pub(super) async fn tell(&mut self, request: InternalServiceRequest) {
        if let Some(handled) = handle_request(&self.this, self.id, request).await {
            self.held.push_back(handled.response);
        }
    }

    /// The next notification: those held first. `None` once the agent dropped the route.
    pub(super) async fn next(&mut self) -> Option<InternalServiceResponse> {
        match self.held.pop_front() {
            Some(held) => Some(held),
            None => self.rx.recv().await,
        }
    }
}

impl<T: IOInterface + Sync, R: Ratchet> Drop for Route<T, R> {
    fn drop(&mut self) {
        let _ = self.this.tx_to_localhost_clients.write().remove(&self.id);
    }
}
