//! A Citadel client the proof scripts drive one step at a time: register, connect, send a
//! workspace request, disconnect — in whatever order a proof needs, against whichever tenant.
//!
//! `run_proof` (lib.rs) is a fixed script; the durability and isolation proofs need steps on
//! either side of a server restart, and against two tenants, so they get this instead. The node
//! lives until `shutdown`, and so does its (in-memory) client account store, which is what lets
//! a proof log back in after the server restarted underneath it.

use citadel_sdk::prelude::*;
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};
use futures::channel::oneshot;
use futures::StreamExt;
use std::cell::RefCell;
use std::rc::Rc;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::future_to_promise;

use crate::session_kernel::SessionKernel;

pub(crate) struct Channel {
    pub(crate) tx: PeerChannelSendHalf<StackedRatchet>,
    pub(crate) rx: PeerChannelRecvHalf<StackedRatchet>,
    session: ClientServerRemote<StackedRatchet>,
}

pub(crate) struct Inner {
    remote: NodeRemote<StackedRatchet>,
    /// The URL the client dials and registers to. The account keeps it, so a browser client can
    /// sign back in: it cannot dial a TCP address, and refuses an account that named none.
    endpoint: citadel_io::WebSocketEndpoint,
    /// The tenant's canonical domain, which an account's recovery phrase is bound to.
    recovery_domain: String,
    pub(crate) channel: RefCell<Option<Channel>>,
    stop_tx: RefCell<Option<oneshot::Sender<()>>>,
}

#[wasm_bindgen]
pub struct ProofClient {
    pub(crate) inner: Rc<Inner>,
}

pub(crate) fn js_err(e: impl std::fmt::Debug) -> JsValue {
    JsError::new(&format!("{e:?}")).into()
}

fn credentials(username: &str, password: &str) -> AuthenticationRequest {
    AuthenticationRequest::credentialed(username, password)
}

/// Start a client node dialling, and registering to, `endpoint`; `recovery_domain` is the tenant's canonical domain, as the agent derives it for a recovery
/// phrase.
#[wasm_bindgen]
pub async fn start_client(
    endpoint: String,
    recovery_domain: String,
    log_filter: String,
) -> Result<ProofClient, JsError> {
    tenant_console_log::init(&log_filter);
    let parsed = citadel_io::WebSocketEndpoint::parse(&endpoint)
        .map_err(|e| JsError::new(&format!("bad endpoint: {e:?}")))?;
    let (remote_tx, remote_rx) = oneshot::channel();
    let (stop_tx, stop_rx) = oneshot::channel();
    let kernel = SessionKernel {
        remote_tx: citadel_io::Mutex::new(Some(remote_tx)),
        stop_rx: citadel_io::Mutex::new(Some(stop_rx)),
    };
    let node = DefaultNodeBuilder::default()
        .with_node_type(NodeType::Peer)
        // Required by the SDK for every node, and only ever handed to a peer connection's ICE
        // agent: a proof client dials its server and never a peer, so these are never contacted.
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::PRODUCTION_DIRECT_PATH_POLICY)
        // The tenant server's maximum (the SDK's test one is the same Custom(10)), and the links
        // this release runs: both required, with no default.
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_link_manager(
            citadel_sdk::prelude::LinkManagerMode::production()
                .map_err(|e| JsError::new(&e.to_string()))?,
        )
        .with_backend(BackendType::InMemory)
        .with_client_config(WasmClientConfig {
            use_tls: false,
            endpoint: Some(endpoint),
            pre_built_stream: None,
            // A proof client dials its server and never a peer, so it holds no WebRTC.
            rtc_host: std::sync::Arc::new(citadel_sdk::prelude::NoRtcHost),
            // The WebSocket alone, as the agent dials until WebTransport routes reach it (R6).
            webtransport: None,
        })
        .build(kernel)
        .map_err(|e| JsError::new(&e.to_string()))?;
    wasm_bindgen_futures::spawn_local(async move {
        if let Err(e) = node.await {
            log::error!(target: "citadel", "[proof] client node ended: {e:?}");
        }
    });
    let remote = remote_rx
        .await
        .map_err(|_| JsError::new("the client node stopped before it started"))?;
    Ok(ProofClient {
        inner: Rc::new(Inner {
            remote,
            endpoint: parsed,
            recovery_domain,
            channel: RefCell::new(None),
            stop_tx: RefCell::new(Some(stop_tx)),
        }),
    })
}

#[wasm_bindgen]
impl ProofClient {
    /// Register an account on the server, with `admission` (a Turnstile token) when the server
    /// asks for one. Resolves, once the server accepted it, with the account's recovery phrase
    /// as a JSON array of its 24 words.
    pub fn register(
        &self,
        username: String,
        password: String,
        admission: Option<String>,
    ) -> js_sys::Promise {
        let inner = self.inner.clone();
        future_to_promise(async move {
            let registered = inner
                .remote
                .register_to_endpoint_admitted(
                    inner.endpoint.clone(),
                    "Proof User",
                    username.as_str(),
                    password.as_str(),
                    default_session_security_settings(),
                    None,
                    admission,
                    Some(inner.recovery_domain.clone()),
                    crate::SERVER_CERTIFICATE,
                )
                .await
                .map_err(js_err)?;
            let phrase = registered
                .recovery_phrase
                .ok_or_else(|| js_err("the server issued no recovery phrase"))?;
            let words = serde_json::to_string(&phrase).map_err(js_err)?;
            Ok(JsValue::from_str(&words))
        })
    }

    /// Log in with an account this client registered, with `admission` when given (a
    /// post-quantum sign-in carrying the token). Resolves with the session CID.
    pub fn connect(
        &self,
        username: String,
        password: String,
        admission: Option<String>,
    ) -> js_sys::Promise {
        let request = match admission {
            None => credentials(&username, &password),
            Some(token) => AuthenticationRequest::sign_in(
                username.clone(),
                SignInFactors::password(password.as_str()).with_admission(token),
            ),
        };
        self.open(request, None)
    }

    /// Log in, publish a new identity for the account, and certify under it the device this
    /// session signed in as (vouch.rs). Resolves with JSON `{ cid, key_hex }`: `key_hex` is
    /// `mailbox_key` as a published mailbox key the server's key check accepts.
    pub fn connect_vouched(
        &self,
        username: String,
        password: String,
        mailbox_key: Vec<u8>,
    ) -> js_sys::Promise {
        self.open(credentials(&username, &password), Some(mailbox_key))
    }

    /// Sign in with the account's recovery phrase (a restricted recovery session), with
    /// `admission` when the server asks for one: a recovery is asked like a fresh sign-in.
    /// Resolves with the session CID.
    pub fn connect_recovery(
        &self,
        username: String,
        phrase: String,
        admission: Option<String>,
    ) -> js_sys::Promise {
        let phrase = RecoverySeed::parse(&phrase)
            .and_then(|seed| RecoveryPhrase::new(seed, self.inner.recovery_domain.clone()));
        match phrase {
            Ok(phrase) => {
                let factors = SignInFactors::recovery_phrase(phrase);
                let factors = match admission {
                    Some(token) => factors.with_admission(token),
                    None => factors,
                };
                self.open(AuthenticationRequest::sign_in(username, factors), None)
            }
            Err(e) => js_sys::Promise::reject(&js_err(e)),
        }
    }

    fn open(&self, request: AuthenticationRequest, vouch: Option<Vec<u8>>) -> js_sys::Promise {
        let inner = self.inner.clone();
        future_to_promise(async move {
            let conn = inner
                .remote
                .connect(
                    request,
                    ConnectMode::Standard { force_login: false },
                    UdpMode::Disabled,
                    None,
                    default_session_security_settings(),
                    None,
                    crate::SERVER_CERTIFICATE,
                )
                .await
                .map_err(js_err)?;
            let cid = conn.cid;
            let vouched = match vouch {
                Some(key) => Some(
                    crate::vouch::publish_identity_and_vouch(&conn, key)
                        .await
                        .map_err(js_err)?,
                ),
                None => None,
            };
            let session = conn.remote.clone();
            let (tx, rx) = conn.split();
            *inner.channel.borrow_mut() = Some(Channel { tx, rx, session });
            Ok(JsValue::from_str(&match vouched {
                None => cid.to_string(),
                Some(key) => {
                    let key_hex: String = key.iter().map(|b| format!("{b:02x}")).collect();
                    serde_json::json!({ "cid": cid.to_string(), "key_hex": key_hex }).to_string()
                }
            }))
        })
    }

    /// Send a `WorkspaceProtocolRequest` (as JSON) and resolve with the response (as JSON).
    pub fn request(&self, request_json: String) -> js_sys::Promise {
        let inner = self.inner.clone();
        future_to_promise(async move {
            let request: WorkspaceProtocolRequest =
                serde_json::from_str(&request_json).map_err(js_err)?;
            let bytes =
                serde_json::to_vec(&WorkspaceProtocolPayload::Request(request)).map_err(js_err)?;
            let mut channel = inner
                .channel
                .borrow_mut()
                .take()
                .ok_or_else(|| js_err("not connected"))?;
            let outcome = exchange(&mut channel, bytes).await;
            *inner.channel.borrow_mut() = Some(channel);
            let response = outcome?;
            Ok(JsValue::from_str(
                &serde_json::to_string(&response).map_err(js_err)?,
            ))
        })
    }

    /// End the session with the server; the client node stays up.
    pub fn disconnect(&self) -> js_sys::Promise {
        let inner = self.inner.clone();
        future_to_promise(async move {
            let channel = inner.channel.borrow_mut().take();
            let channel = channel.ok_or_else(|| js_err("not connected"))?;
            channel.session.disconnect().await.map_err(js_err)?;
            Ok(JsValue::UNDEFINED)
        })
    }

    /// Stop the client node.
    pub fn shutdown(&self) -> js_sys::Promise {
        let inner = self.inner.clone();
        future_to_promise(async move {
            let _ = inner.channel.borrow_mut().take();
            let shutdown = inner.remote.shutdown().await;
            if let Some(stop) = inner.stop_tx.borrow_mut().take() {
                let _ = stop.send(());
            }
            shutdown.map_err(js_err)?;
            Ok(JsValue::UNDEFINED)
        })
    }
}

async fn exchange(
    channel: &mut Channel,
    bytes: Vec<u8>,
) -> Result<WorkspaceProtocolResponse, JsValue> {
    channel.tx.send(bytes).await.map_err(js_err)?;
    let reply = channel
        .rx
        .next()
        .await
        .ok_or_else(|| js_err("channel closed before a response arrived"))?;
    match serde_json::from_slice::<WorkspaceProtocolPayload>(reply.as_ref()) {
        Ok(WorkspaceProtocolPayload::Response(response)) => Ok(*response),
        Ok(other) => Err(js_err(format!("expected a response, got {other:?}"))),
        Err(e) => Err(js_err(format!("undecodable reply: {e}"))),
    }
}
