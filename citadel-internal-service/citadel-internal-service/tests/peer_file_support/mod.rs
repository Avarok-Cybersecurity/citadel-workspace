//! Two people on one server, each with an agent of their own, every one of them keeping its data
//! under one directory so it can all be started again on it.

use crate::restart::Host;
use crate::support::{expect, open, register, sign_in_after_restart, spawn_agent, Stream};

use citadel_internal_service_connector::connector::WrappedSink;
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::*;
use std::error::Error;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub type Result<T> = std::result::Result<T, Box<dyn Error>>;

/// One person's window on their own agent.
pub struct Person {
    sink: WrappedSink<TcpIOInterface>,
    pub stream: Stream,
    pub cid: u64,
}

impl Person {
    /// Signs `name` in from the data under `root`: registering if `new`, else with the password.
    pub async fn arrive(root: &Path, server: &str, name: &str, new: bool) -> Result<Self> {
        let (address, _agent) = spawn_agent(&root.join(name)).await?;
        let (mut sink, mut stream) = open(address).await?;
        let cid = if new {
            register(&mut sink, &mut stream, server, name).await??
        } else {
            sign_in_after_restart(&mut sink, &mut stream, server, name).await?
        };
        Ok(Self { sink, stream, cid })
    }

    pub async fn ask(&mut self, request: InternalServiceRequest) -> Result<()> {
        common::send(&mut self.sink, request).await
    }

    pub async fn register_with(&mut self, peer_cid: u64) -> Result<()> {
        self.ask(InternalServiceRequest::PeerRegister {
            request_id: Uuid::new_v4(),
            cid: self.cid,
            peer_cid,
            session_security_settings: default_session_security_settings(),
            connect_after_register: false,
            peer_session_password: None,
        })
        .await
    }

    async fn connect_to(&mut self, peer_cid: u64) -> Result<()> {
        self.ask(InternalServiceRequest::PeerConnect {
            request_id: Uuid::new_v4(),
            cid: self.cid,
            peer_cid,
            udp_mode: Default::default(),
            session_security_settings: default_session_security_settings(),
            peer_session_password: None,
            turn: None,
        })
        .await
    }

    /// The end of the transfer under way: the path a received file was written to, if any.
    pub async fn transferred(&mut self) -> Result<Option<PathBuf>> {
        let mut received = None;
        let outcome = expect(&mut self.stream, |response| match response {
            InternalServiceResponse::SendFileRequestFailure(failure) => Some(Err(failure.message)),
            InternalServiceResponse::DownloadFileFailure(failure) => Some(Err(failure.message)),
            InternalServiceResponse::FileTransferTickNotification(tick) => match tick.status {
                ObjectTransferStatus::ReceptionBeginning(path, _) => {
                    received = Some(path);
                    None
                }
                ObjectTransferStatus::TransferComplete => Some(Ok(None)),
                ObjectTransferStatus::ReceptionComplete => Some(Ok(received.clone())),
                ObjectTransferStatus::Fail(err) => Some(Err(err)),
                _ => None,
            },
            _ => None,
        })
        .await?;
        outcome.map_err(Into::into)
    }

    pub async fn leave(mut self) -> Result<()> {
        let (request_id, cid) = (Uuid::new_v4(), self.cid);
        self.ask(InternalServiceRequest::Disconnect { request_id, cid })
            .await?;
        expect(&mut self.stream, |response| {
            matches!(response, InternalServiceResponse::DisconnectNotification(_)).then_some(())
        })
        .await
    }
}

/// The server keeping its accounts under `root`, on the address it had there before, if any: an
/// account's file key is derived from the server's address.
pub fn spawn_server(root: &Path) -> Result<String> {
    let written = root.join("server.port");
    let port: u16 = match std::fs::read_to_string(&written) {
        Ok(port) => port.parse()?,
        Err(_) => 0,
    };
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let (_running, addr) = Host::at(&root.join("server")).start(listener);
    std::fs::write(written, addr.port().to_string())?;
    Ok(addr.to_string())
}

pub async fn connect(owner: &mut Person, holder: &mut Person) -> Result<()> {
    owner.connect_to(holder.cid).await?;
    let answered = expect(&mut holder.stream, |response| match response {
        InternalServiceResponse::PeerConnectNotification(asked) => Some(asked.answered_by_agent),
        _ => None,
    })
    .await?;
    if !answered {
        holder.connect_to(owner.cid).await?;
    }
    for person in [owner, holder] {
        expect(&mut person.stream, |response| {
            matches!(response, InternalServiceResponse::PeerConnectSuccess(_)).then_some(())
        })
        .await?;
    }
    Ok(())
}
