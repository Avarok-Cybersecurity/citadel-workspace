//! For `an_agent_messenger_reaches_every_device.rs`: a server hosting the mailbox, agents that
//! run the shipped device messenger (`AGENT_MESSENGER`), and the four mailbox requests as the UI
//! sends them.

use crate::agent_process::AgentProcess;
use crate::identity::p2p::End;
use crate::identity::{open, signed_in, spawn_identity_agent_with};
use crate::mailbox_support::{service, MailboxKernel, Svc};
use crate::pairing::sign_in;
use crate::support::expect;
use citadel_internal_service::kernel::p2p_kex::{KexStores, MemoryPeerKeyStore, PeerKeyStore};
use citadel_internal_service::AGENT_MESSENGER;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MailboxDevice, MailboxFailure, MailboxItem,
    MailboxPosition, MailboxSent, MailboxState, MailboxTaken,
};
use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::task::JoinHandle;
use uuid::Uuid;

/// The mailbox server on the first address `localhost` resolves to, by the name it is dialled.
pub async fn spawn_mailbox_server() -> Result<(String, Arc<Svc>), Box<dyn Error>> {
    let first = tokio::net::lookup_host("localhost:0")
        .await?
        .next()
        .ok_or("localhost resolves to nothing")?;
    let listener = std::net::TcpListener::bind(first)?;
    let addr = format!("localhost:{}", listener.local_addr()?.port());
    let svc = service();
    let (server, _) =
        common::server_test_node_on_listener(MailboxKernel(svc.clone()), listener, |_| {});
    tokio::spawn(async move {
        let _ = server.await;
    });
    Ok((addr, svc))
}

/// What an agent keeps beside its accounts. Held by the test, so an agent restarted on the same
/// store finds its pins, standings and mailbox keys as it left them, as it would on disk.
#[derive(Clone)]
pub struct Kept {
    pins: Arc<dyn PeerKeyStore>,
    standings: Arc<dyn PeerKeyStore>,
    mailbox_keys: Arc<dyn PeerKeyStore>,
}

impl Kept {
    pub fn fresh() -> Self {
        Self {
            pins: Arc::new(MemoryPeerKeyStore::default()),
            standings: Arc::new(MemoryPeerKeyStore::default()),
            mailbox_keys: Arc::new(MemoryPeerKeyStore::default()),
        }
    }

    /// Whether the stored standings name `cid`.
    pub async fn standing_of(&self, cid: u64) -> Result<bool, String> {
        let stored = self.standings.load().await?.unwrap_or_default();
        Ok(stored.windows(8).any(|number| number == cid.to_le_bytes()))
    }
}

/// An identity agent running a device messenger per session, with the binary's values.
pub async fn spawn_messenger_agent(
    store: &std::path::Path,
    kept: &Kept,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    let kex = KexStores {
        pins: kept.pins.clone(),
        standings: kept.standings.clone(),
        mailbox_keys: kept.mailbox_keys.clone(),
    };
    spawn_identity_agent_with(store, kex, Some(AGENT_MESSENGER)).await
}

/// `spawn_messenger_agent`, as a process of its own: for an agent the test restarts.
pub async fn start_messenger_agent_process(
    store: &std::path::Path,
    kept: &Kept,
) -> Result<(SocketAddr, AgentProcess), Box<dyn Error>> {
    let (store, kept) = (store.to_path_buf(), kept.clone());
    AgentProcess::start(move || async move { spawn_messenger_agent(&store, &kept).await }).await
}

fn request_id_of(request: &InternalServiceRequest) -> Uuid {
    match request {
        InternalServiceRequest::MailboxSend { request_id, .. }
        | InternalServiceRequest::MailboxTake { request_id, .. }
        | InternalServiceRequest::MailboxCommit { request_id, .. }
        | InternalServiceRequest::GetMailboxState { request_id, .. } => *request_id,
        other => panic!("not a mailbox request: {other:?}"),
    }
}

/// Sends a mailbox request on `end` and waits for its answer: `pick`'s, or the refusal.
async fn ask<T>(
    end: &mut End,
    request: InternalServiceRequest,
    mut pick: impl FnMut(InternalServiceResponse) -> Option<T>,
) -> Result<Result<T, MailboxFailure>, Box<dyn Error>> {
    let request_id = request_id_of(&request);
    common::send(&mut end.sink, request).await?;
    expect(&mut end.stream, |r| match r {
        InternalServiceResponse::MailboxFailure(f) if f.request_id == Some(request_id) => {
            Some(Err(f))
        }
        other => pick(other).map(Ok),
    })
    .await
}

pub async fn send(
    end: &mut End,
    to: Vec<u64>,
    body: &[u8],
) -> Result<Result<MailboxSent, MailboxFailure>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::MailboxSend {
        request_id,
        cid: end.cid,
        to,
        body: body.to_vec(),
        ttl_ms: None,
    };
    ask(end, request, |r| match r {
        InternalServiceResponse::MailboxSent(s) if s.request_id == Some(request_id) => Some(s),
        _ => None,
    })
    .await
}

pub async fn take(end: &mut End) -> Result<Result<MailboxTaken, MailboxFailure>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::MailboxTake {
        request_id,
        cid: end.cid,
    };
    ask(end, request, |r| match r {
        InternalServiceResponse::MailboxTaken(t) if t.request_id == Some(request_id) => Some(t),
        _ => None,
    })
    .await
}

/// Keeps `items`: commits the highest seq taken from each sender.
pub async fn commit(end: &mut End, items: &[MailboxItem]) -> Result<(), Box<dyn Error>> {
    let mut through: Vec<MailboxPosition> = Vec::new();
    for item in items {
        match through.iter_mut().find(|p| p.from == item.from) {
            Some(p) => p.seq = p.seq.max(item.seq),
            None => through.push(MailboxPosition {
                from: item.from.clone(),
                seq: item.seq,
            }),
        }
    }
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::MailboxCommit {
        request_id,
        cid: end.cid,
        through,
    };
    ask(end, request, |r| match r {
        InternalServiceResponse::MailboxCommitted(c) if c.request_id == Some(request_id) => {
            Some(())
        }
        _ => None,
    })
    .await?
    .map_err(|f| format!("commit refused: {f:?}").into())
}

pub async fn state(end: &mut End) -> Result<Result<MailboxState, MailboxFailure>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::GetMailboxState {
        request_id,
        cid: end.cid,
    };
    ask(end, request, |r| match r {
        InternalServiceResponse::MailboxState(s) if s.request_id == Some(request_id) => Some(s),
        _ => None,
    })
    .await
}

/// Takes on `end` until `want` holds for everything taken so far, or the deadline passes.
pub async fn take_until(
    end: &mut End,
    want: impl Fn(&MailboxTaken) -> bool,
) -> Result<MailboxTaken, Box<dyn Error>> {
    let mut all = MailboxTaken {
        cid: end.cid,
        items: vec![],
        delivered: vec![],
        expired: vec![],
        request_id: None,
    };
    for _ in 0..60 {
        let more = take(end)
            .await?
            .map_err(|f| format!("take refused: {f:?}"))?;
        all.items.extend(more.items);
        all.delivered.extend(more.delivered);
        all.expired.extend(more.expired);
        if want(&all) {
            return Ok(all);
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    Err(format!("never took what was wanted; took {all:?}").into())
}

/// The devices a send's copies went to.
pub fn devices_of(sent: &MailboxSent) -> Vec<MailboxDevice> {
    let mut devices: Vec<MailboxDevice> =
        sent.deliveries.iter().map(|d| d.device.clone()).collect();
    devices.sort();
    devices
}

pub async fn end_at(agent: std::net::SocketAddr) -> Result<End, Box<dyn Error>> {
    let (sink, stream) = open(agent).await?;
    Ok(End {
        sink,
        stream,
        cid: 0,
    })
}

pub async fn sign_in_as(
    end: &mut End,
    server: &str,
    password: Option<&str>,
) -> Result<(), Box<dyn Error>> {
    let request = sign_in(server, "alice", password);
    let InternalServiceRequest::Connect { request_id, .. } = &request else {
        unreachable!()
    };
    let request_id = *request_id;
    common::send(&mut end.sink, request).await?;
    end.cid = signed_in(&mut end.stream, request_id).await??.cid;
    Ok(())
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
