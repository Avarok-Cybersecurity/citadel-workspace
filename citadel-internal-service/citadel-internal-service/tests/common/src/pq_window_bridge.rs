//! A window handed to a test as channels, keeping what arrived before the hand-over.
//!
//! The agent does not order a session's notifications after the answer to the request that
//! opened it: a group the server restores at sign-in can replay what it held for the device
//! before `ConnectSuccess` is sent. A window waiting for that answer must keep them, as a page
//! does, rather than pass over them.

use crate::bridge_to_test;
use crate::pq_window::{FakeKey, Window, WAIT};
use citadel_internal_service_connector::connector::{WrappedSink, WrappedStream};
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_types::{
    ConfigCommand, InternalServiceRequest, InternalServiceResponse, SessionAttached,
};
use futures::StreamExt;
use std::error::Error;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use uuid::Uuid;

impl Window {
    /// A window over a connection another helper opened.
    pub fn over(sink: WrappedSink<TcpIOInterface>, stream: WrappedStream<TcpIOInterface>) -> Self {
        Self {
            sink,
            stream,
            held: Vec::new(),
        }
    }

    /// "Open here too": joins the session `cid` with `password`, answering its key challenges.
    pub async fn open_here_too(
        &mut self,
        cid: u64,
        password: Option<&str>,
        key: Option<&FakeKey>,
    ) -> Result<(Result<SessionAttached, String>, usize), Box<dyn Error>> {
        let request_id = Uuid::new_v4();
        self.send(InternalServiceRequest::ConnectionManagement {
            request_id,
            management_command: ConfigCommand::AttachSession {
                session_cid: cid,
                proof: crate::multi_window::password(password.unwrap_or_default()),
                security_key: key.is_some(),
            },
        })
        .await?;
        let outcome = self.answer_of(request_id, key).await?;
        let joined = match outcome.response {
            InternalServiceResponse::SessionAttached(joined) => Ok(joined),
            InternalServiceResponse::ConnectionManagementFailure(refused) => Err(refused.error),
            other => return Err(format!("not an attach answer: {other:?}").into()),
        };
        Ok((joined, outcome.challenges.len()))
    }

    /// The next response, whatever it is about: what the window held first.
    pub async fn next(&mut self) -> Result<InternalServiceResponse, Box<dyn Error>> {
        if !self.held.is_empty() {
            return Ok(self.held.remove(0));
        }
        tokio::time::timeout(WAIT, self.stream.next())
            .await?
            .ok_or_else(|| "the agent closed the connection".into())
    }

    /// Key challenges that reached this window for requests it was not waiting on.
    pub fn challenges_held(&self) -> usize {
        self.held
            .iter()
            .filter(|r| {
                matches!(
                    r,
                    InternalServiceResponse::SecurityKeyChallengeNotification(_)
                )
            })
            .count()
    }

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
