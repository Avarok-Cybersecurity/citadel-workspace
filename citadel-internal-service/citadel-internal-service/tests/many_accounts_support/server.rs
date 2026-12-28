//! A workspace server whose answers say which server, account and message they belong to.

use crate::common;
use citadel_sdk::prelude::*;
use futures::StreamExt;
use std::net::SocketAddr;

/// Answers every message with its own name, the account the message came from and its text, and
/// keeps every file it is sent.
struct AnsweringServer(&'static str);

#[async_trait]
impl NetKernel<StackedRatchet> for AnsweringServer {
    fn load_remote(&mut self, _remote: NodeRemote<StackedRatchet>) -> Result<(), NetworkError> {
        Ok(())
    }

    async fn on_start(&self) -> Result<(), NetworkError> {
        Ok(())
    }

    async fn on_node_event_received(
        &self,
        event: NodeResult<StackedRatchet>,
    ) -> Result<(), NetworkError> {
        match event {
            NodeResult::ConnectSuccess(connected) => {
                let (server, cid) = (self.0, connected.session_cid);
                let (mut tx, mut rx) = connected.channel.split();
                drop(tokio::spawn(async move {
                    while let Some(message) = rx.next().await {
                        let text = String::from_utf8_lossy(message.as_ref()).into_owned();
                        if tx.send(answer(server, cid, &text)).await.is_err() {
                            break;
                        }
                    }
                }));
            }
            NodeResult::ObjectTransferHandle(transfer) => {
                let mut handle = transfer.handle;
                handle.accept()?;
                drop(tokio::spawn(async move {
                    while handle.next().await.is_some() {}
                }));
            }
            _ => {}
        }
        Ok(())
    }

    async fn on_stop(&mut self) -> Result<(), NetworkError> {
        Ok(())
    }
}

pub fn answer(server: &str, cid: u64, text: &str) -> Vec<u8> {
    format!("{server} to {cid}: {text}").into_bytes()
}

pub fn start_server(name: &'static str) -> SocketAddr {
    let (node, addr) =
        common::server_test_node_skip_cert_verification(AnsweringServer(name), |_| {});
    drop(tokio::spawn(node));
    addr
}
