//! Helpers for `account_server_host.rs`: a server, restartable agents, and the requests.

use citadel_internal_service_test_common as common;

use citadel_internal_service::data_format::STORE_LOCK_FILE;
use citadel_internal_service_connector::connector::{
    InternalServiceConnector, WrappedSink, WrappedStream,
};
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_types::{
    AccountInformation, Accounts, GetSessionsResponse, InternalServiceRequest,
    InternalServiceResponse, RegisterFailure, SessionInformation,
};
use citadel_sdk::prefabs::server::empty::EmptyKernel;
use citadel_sdk::prelude::*;
use futures::StreamExt;
use std::error::Error;
use std::net::SocketAddr;
use std::time::Duration;
use uuid::Uuid;

mod agent;
// Each test binary that includes this module uses some of them.
#[allow(unused_imports)]
pub use agent::{
    spawn_agent, spawn_agent_healing_once, spawn_agent_healing_once_kept, spawn_agent_keeping,
    spawn_agent_with, start_agent_process,
};

pub type Stream = WrappedStream<TcpIOInterface>;

pub const PASSWORD: &str = "server-host-password";
pub const TIMEOUT: Duration = Duration::from_secs(30);

/// A workspace server on the first address `localhost` resolves to, so registering to
/// `localhost:<port>` dials the address the server is actually on.
pub async fn spawn_server() -> Result<u16, Box<dyn Error>> {
    let first = tokio::net::lookup_host("localhost:0")
        .await?
        .next()
        .ok_or("localhost resolves to nothing")?;
    let listener = std::net::TcpListener::bind(first)?;
    let (server, addr) = common::server_test_node_on_listener(
        EmptyKernel::<StackedRatchet>::default(),
        listener,
        |_| {},
    );
    tokio::spawn(server);
    Ok(addr.port())
}

/// The request that signs `name` in on `typed`.
pub fn sign_in(typed: &str, name: &str) -> InternalServiceRequest {
    InternalServiceRequest::Connect {
        resume_lifetime_s: None,
        request_id: Uuid::new_v4(),
        username: name.to_string(),
        server_address: typed.to_string(),
        password: Some(PASSWORD.as_bytes().to_vec().into()),
        security_key: false,
        recovery_phrase: None,
        connect_mode: citadel_sdk::prelude::ConnectMode::Standard { force_login: false },
        udp_mode: Default::default(),
        keep_alive_timeout: None,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        server_password: None,
        admission_token: None,
    }
}

/// Signs `name` in on `typed` after an agent restart. The server may still hold the stopped
/// agent's session for a moment, so this retries until it lets go.
pub async fn sign_in_after_restart(
    sink: &mut WrappedSink<TcpIOInterface>,
    stream: &mut Stream,
    typed: &str,
    name: &str,
) -> Result<u64, Box<dyn Error>> {
    let mut last = String::new();
    for _ in 0..20 {
        common::send(sink, sign_in(typed, name)).await?;
        let outcome = expect(stream, |response| match response {
            InternalServiceResponse::ConnectSuccess(success) => Some(Ok(success.cid)),
            InternalServiceResponse::ConnectFailure(failure) => Some(Err(failure.message)),
            _ => None,
        })
        .await?;
        match outcome {
            Ok(cid) => return Ok(cid),
            Err(message) => {
                last = message;
                tokio::time::sleep(Duration::from_millis(500)).await
            }
        }
    }
    Err(format!("never reconnected after the restart: {last}").into())
}

/// Every file an agent keeps under `dir`, but the one it holds locked while it runs: Windows lets
/// nobody else read that one, and it holds no data.
pub fn data_files(
    dir: &std::path::Path,
) -> std::io::Result<std::collections::BTreeMap<std::path::PathBuf, Vec<u8>>> {
    let mut found = std::collections::BTreeMap::new();
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            found.extend(data_files(&path)?);
        } else if path.file_name() != Some(STORE_LOCK_FILE.as_ref()) {
            let bytes = std::fs::read(&path)?;
            let _first = found.insert(path, bytes);
        }
    }
    Ok(found)
}

pub fn temp_store() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("citadel-server-host-{}", Uuid::new_v4()))
}

pub async fn open(
    agent: SocketAddr,
) -> Result<(WrappedSink<TcpIOInterface>, Stream), Box<dyn Error>> {
    Ok(InternalServiceConnector::connect(agent).await?.split())
}

/// The next response `pick` accepts, skipping notifications that are not it.
pub async fn expect<T>(
    stream: &mut Stream,
    mut pick: impl FnMut(InternalServiceResponse) -> Option<T>,
) -> Result<T, Box<dyn Error>> {
    loop {
        let response = tokio::time::timeout(TIMEOUT, stream.next())
            .await?
            .ok_or("agent closed the connection")?;
        if let Some(found) = pick(response) {
            return Ok(found);
        }
    }
}

pub async fn register(
    sink: &mut WrappedSink<TcpIOInterface>,
    stream: &mut Stream,
    server_addr: &str,
    username: &str,
) -> Result<Result<u64, String>, Box<dyn Error>> {
    register_with(
        sink,
        stream,
        server_addr,
        username,
        citadel_sdk::prelude::default_session_security_settings(),
    )
    .await
}

pub async fn register_with(
    sink: &mut WrappedSink<TcpIOInterface>,
    stream: &mut Stream,
    server_addr: &str,
    username: &str,
    session_security_settings: SessionSecuritySettings,
) -> Result<Result<u64, String>, Box<dyn Error>> {
    common::send(
        sink,
        InternalServiceRequest::Register {
            resume_lifetime_s: None,
            request_id: Uuid::new_v4(),
            server_addr: server_addr.to_string(),
            full_name: "Server Host".to_string(),
            username: username.to_string(),
            proposed_password: PASSWORD.as_bytes().to_vec().into(),
            connect_after_register: true,
            session_security_settings,
            server_password: None,
            admission_token: None,
        },
    )
    .await?;
    expect(stream, |response| match response {
        InternalServiceResponse::ConnectSuccess(success) => Some(Ok(success.cid)),
        InternalServiceResponse::RegisterFailure(RegisterFailure { message, .. }) => {
            Some(Err(message))
        }
        InternalServiceResponse::ConnectFailure(failure) => Some(Err(failure.message)),
        _ => None,
    })
    .await
}

pub async fn account(
    sink: &mut WrappedSink<TcpIOInterface>,
    stream: &mut Stream,
    cid: Option<u64>,
) -> Result<Vec<(u64, AccountInformation)>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    common::send(
        sink,
        InternalServiceRequest::GetAccountInformation { request_id, cid },
    )
    .await?;
    expect(stream, |response| match response {
        InternalServiceResponse::GetAccountInformationResponse(Accounts {
            accounts,
            request_id: Some(id),
            ..
        }) if id == request_id => Some(accounts.into_iter().collect()),
        _ => None,
    })
    .await
}

pub async fn session(
    sink: &mut WrappedSink<TcpIOInterface>,
    stream: &mut Stream,
    cid: u64,
) -> Result<SessionInformation, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    common::send(sink, InternalServiceRequest::GetSessions { request_id }).await?;
    let sessions = expect(stream, |response| match response {
        InternalServiceResponse::GetSessionsResponse(GetSessionsResponse {
            sessions,
            request_id: Some(id),
            ..
        }) if id == request_id => Some(sessions),
        _ => None,
    })
    .await?;
    Ok(sessions
        .into_iter()
        .find(|session| session.cid == cid)
        .ok_or(format!("no session for {cid}"))?)
}

pub fn username() -> String {
    format!("host.{}", &Uuid::new_v4().to_string()[..8])
}
