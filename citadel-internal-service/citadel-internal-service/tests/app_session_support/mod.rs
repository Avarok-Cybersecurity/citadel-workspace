//! Helpers for `an_app_session_reconnects_under_its_cid.rs`: in-process Citadel servers that
//! answer the identity challenge, the workspace server's grant question and (the app's server)
//! echo every other frame; a front that can cut every link; and an agent with an identity and
//! app egress, which reaches the app server as a pinned one: named by a domain with no port,
//! dialled at the front's loopback address.
//!
//! The grant question and answer are JSON this test defines (`{"q":[install,tag]}`,
//! `{"grant":{…}}`, `{"changed":true}`): the shipped codec is the workspace protocol's, in the parent repository.

use citadel_identity::{canonical_domain, fingerprint, server_id, CanonicalDomain, ServerKey};
use citadel_internal_service::kernel::identity::{
    IdentityConfig, MemoryIdentityStore, MonotonicClock, SignLimits,
};
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::{AppNetConfig, AppSessionConfig, PinEntry};
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_sdk::prefabs::server::client_connect_listener::ClientConnectListenerKernel;
use citadel_sdk::prelude::*;
use futures::StreamExt;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::watch;

mod authority;
use authority::JsonAuthority;

pub const APP_ID: &str = "work.synchronized.app";
pub const ECHO: &[u8] = b"echo:";
/// What a server says when it grants something else than before.
pub const CHANGED: &[u8] = br#"{"changed":true}"#;

/// One in-process server: the name it signs under, where it is dialled, and every CID it
/// accepted, in order.
pub struct Node {
    pub domain: String,
    pub dial: String,
    pub seed: [u8; 32],
    pub accepted: Arc<Mutex<Vec<u64>>>,
    /// The servers it grants every install that asks. Sending new ones tells its members that
    /// their installs changed.
    pub grants: watch::Sender<Vec<String>>,
    /// How many of the sessions it accepted are over.
    pub ended: watch::Receiver<usize>,
}

impl Node {
    pub fn fp(&self) -> String {
        fingerprint(ServerKey::from_seed(&self.seed).public_key())
    }
}

async fn first_localhost() -> Result<SocketAddr, Box<dyn Error>> {
    Ok(tokio::net::lookup_host("localhost:0")
        .await?
        .next()
        .ok_or("localhost resolves to nothing")?)
}

fn answer(
    frame: &[u8],
    cid: u64,
    key: &ServerKey,
    domain: &CanonicalDomain,
    grants: &[String],
) -> Vec<u8> {
    let value: Value = serde_json::from_slice(frame).unwrap_or(Value::Null);
    if let Some(nonce) = value["Request"]["ServerIdentityChallenge"]["nonce"].as_array() {
        let nonce: Vec<u8> = nonce
            .iter()
            .filter_map(Value::as_u64)
            .map(|n| n as u8)
            .collect();
        let nonce: [u8; 32] = nonce.try_into().expect("a 32-byte nonce");
        let reply = json!({"Response": {"ServerIdentity": {
            "domain": domain.as_str(),
            "pk": key.public_key().as_bytes().to_vec(),
            "sig": key.sign_challenge(domain, cid, &nonce),
        }}});
        return serde_json::to_vec(&reply).unwrap();
    }
    if let Some(q) = value["q"].as_array() {
        let reply = json!({"grant": {"install_id": q[0], "tag": q[1], "servers": grants}});
        return serde_json::to_vec(&reply).unwrap();
    }
    [ECHO, frame].concat()
}

/// A server on `listener`, signing as `domain` and dialled at `dial`, granting `grants` to every
/// install that asks. One that `holds_sessions` keeps a dropped session for its client's heal
/// (managed links); one that does not leaves the agent to sign its app session in again.
pub fn spawn_node(
    listener: std::net::TcpListener,
    domain: String,
    dial: String,
    seed: [u8; 32],
    grants: Vec<String>,
    holds_sessions: bool,
) -> Result<Node, Box<dyn Error>> {
    let canonical = canonical_domain(&domain)?;
    let accepted = Arc::new(Mutex::new(Vec::new()));
    let seen = accepted.clone();
    let (grants, granted) = watch::channel(grants);
    let (over, ended) = watch::channel(0);
    let kernel = ClientConnectListenerKernel::new(
        move |conn: CitadelClientServerConnection<StackedRatchet>| {
            let (canonical, seen) = (canonical.clone(), seen.clone());
            let (mut granted, over) = (granted.clone(), over.clone());
            async move {
                let cid = conn.cid;
                seen.lock().push(cid);
                let key = ServerKey::from_seed(&seed);
                let (mut sink, mut stream) = conn.split();
                granted.mark_unchanged();
                loop {
                    let reply = tokio::select! {
                        frame = stream.next() => {
                            let Some(frame) = frame else { break };
                            let grants = granted.borrow().clone();
                            answer(frame.as_ref(), cid, &key, &canonical, &grants)
                        }
                        Ok(()) = granted.changed() => CHANGED.to_vec(),
                    };
                    sink.send(reply).await?;
                }
                over.send_modify(|n| *n += 1);
                Ok(())
            }
        },
    );
    let (server, _) = common::server_test_node_on_listener(
        Box::new(kernel) as Box<dyn NetKernel<StackedRatchet>>,
        listener,
        |builder| {
            // A V2 app account's name, `<id_fp>.app-<install>@<server>`, is longer than the
            // SDK's default 37 bytes; a server that hosts apps raises the limit (the identity's
            // own bound is 255).
            let mut misc = common::pq::pq_server_misc();
            misc.credential_requirements.max_username_length = u8::MAX;
            builder.with_server_misc_settings(misc);
            // As a real server: its sessions resume under the key it answers with.
            let resumes_under = server_id(ServerKey::from_seed(&seed).public_key());
            builder.with_server_id(citadel_sdk::prelude::ServerId::new(resumes_under));
            if !holds_sessions {
                builder.with_link_manager(LinkManagerMode::Legacy);
            }
        },
    );
    tokio::spawn(async move {
        let _ = server.await;
    });
    Ok(Node {
        domain,
        dial,
        seed,
        accepted,
        grants,
        ended,
    })
}

/// A server reached directly at its own port, and named by it: `localhost:<port>`.
pub async fn spawn_direct(seed: [u8; 32], grants: Vec<String>) -> Result<Node, Box<dyn Error>> {
    let listener = std::net::TcpListener::bind(first_localhost().await?)?;
    let named = format!("localhost:{}", listener.local_addr()?.port());
    spawn_node(listener, named.clone(), named, seed, grants, true)
}

/// A server named `domain`, reached only through a front at `localhost:<port>` whose `cut`
/// resets every live link at once. It holds no dropped session, so a cut is answered by the
/// agent's own reconnect of the app session.
pub async fn spawn_behind_front(
    seed: [u8; 32],
    domain: &str,
) -> Result<(Node, watch::Sender<u64>), Box<dyn Error>> {
    let front = tokio::net::TcpListener::bind(first_localhost().await?).await?;
    let dial = format!("localhost:{}", front.local_addr()?.port());
    let listener = std::net::TcpListener::bind(first_localhost().await?)?;
    let upstream = listener.local_addr()?;
    let node = spawn_node(listener, domain.to_string(), dial, seed, Vec::new(), false)?;
    let (cut, _) = watch::channel(0u64);
    let cuts = cut.clone();
    tokio::spawn(async move {
        while let Ok((mut inbound, _)) = front.accept().await {
            let mut cut = cuts.subscribe();
            cut.mark_unchanged();
            tokio::spawn(async move {
                let Ok(mut outbound) = tokio::net::TcpStream::connect(upstream).await else {
                    return;
                };
                tokio::select! {
                    _ = tokio::io::copy_bidirectional(&mut inbound, &mut outbound) => {}
                    _ = cut.changed() => {}
                }
            });
        }
    });
    Ok((node, cut))
}

/// An agent holding an identity, asking the workspace server about installs, with `app` a
/// pinned server dialled at `app.dial` (in-process servers speak TCP, not the `wss://` a
/// well-known document names); its accounts under `store`.
pub async fn spawn_agent(
    app: &Node,
    store: &std::path::Path,
) -> Result<SocketAddr, Box<dyn Error>> {
    let bind: SocketAddr = format!("127.0.0.1:{}", common::get_free_port()).parse()?;
    let kernel = CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
        bind,
        citadel_internal_service::SERVER_RECONNECT,
        common::test_transfers(),
        common::test_launcher(),
        common::TEST_SERVER_CERTIFICATE,
        common::test_tenant_hosts(),
    )
    .await?
    .with_identity(IdentityConfig {
        store: Arc::new(MemoryIdentityStore::default()),
        well_known: Arc::new(crate::identity::NoFetch),
        codec: Arc::new(crate::identity::JsonCodec),
        unlock_idle: Duration::from_secs(3600),
        sign_limits: SignLimits::PROTOCOL,
        clock: Arc::new(MonotonicClock),
    })
    .with_app_net(
        AppNetConfig {
            page_origin_hosts: vec!["app.test.invalid".to_string()],
            agent_port: bind.port(),
        },
        Arc::new(JsonAuthority),
    )
    .with_app_sessions(AppSessionConfig::new([PinEntry {
        domain: app.domain.clone(),
        fingerprint: app.fp(),
        dial: app.dial.clone(),
    }])?);
    let mut builder = NodeBuilder::<StackedRatchet>::default();
    let node = common::test_stun_servers()
        .apply(&mut builder)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_backend(BackendType::Filesystem(
            store.to_string_lossy().into_owned(),
        ))
        .with_node_type(NodeType::Peer)
        .as_test_agent(&kernel)
        .build(kernel)?;
    tokio::spawn(async move {
        let _ = node.await;
    });
    tokio::time::sleep(Duration::from_millis(500)).await;
    Ok(bind)
}
