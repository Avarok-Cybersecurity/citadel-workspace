//! The worker's entry point. The worker script (worker/agent-worker.js) queues whatever the
//! page posts while this module loads, then calls `attach` with that queue; from then on
//! every message arrives here. The first must be `start`; every later one a `frame` to an active
//! agent, or a `handover` request to a standby (citadel-internal-service docs/AGENT-HANDOVER.md).

use crate::config::{AgentConfig, WebRtc};
use crate::envelope::{AgentToPage, PageToAgent};
use crate::port_io::WorkerPortInterface;
use citadel_internal_service::kernel::browser_records::BrowserShelf;
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::{
    clear_leftovers, BrowserTransferRoot, NetworkHints, AGENT_MESSENGER, AGENT_SUPERVISOR,
    SERVER_RECONNECT,
};
use citadel_internal_service_types::{InternalServicePayload, InternalServiceRequest};
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use citadel_io::tokio::task::LocalSet;
use citadel_sdk::prelude::{NoRtcHost, NodeBuilder, RtcHost, StackedRatchet, WasmClientConfig};
use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;
use tracing_subscriber::filter::LevelFilter;
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::{DedicatedWorkerGlobalScope, MessageEvent, MessagePort};

/// Where files being sent are staged, in the agent's store beside its accounts.
const STAGED: &str = "staged";

type Inbound = std::io::Result<InternalServicePayload>;

fn scope() -> DedicatedWorkerGlobalScope {
    js_sys::global().unchecked_into()
}

/// u64 as BigInt and bytes as Uint8Array, as the page's WASM client hands them over.
pub(crate) fn post(message: &AgentToPage) {
    let serializer =
        serde_wasm_bindgen::Serializer::new().serialize_large_number_types_as_bigints(true);
    match serde::Serialize::serialize(message, &serializer) {
        Ok(value) => {
            if let Err(err) = scope().post_message(&value) {
                web_sys::console::error_2(&"[in-page agent] postMessage failed".into(), &err);
            }
        }
        Err(err) => web_sys::console::error_1(&format!("[in-page agent] {err}").into()),
    }
}

fn fatal(reason: String) {
    web_sys::console::error_1(&format!("[in-page agent] fatal: {reason}").into());
    post(&AgentToPage::Fatal { reason });
}

/// What the page's messages feed: before `start`, the receiver waiting for the node.
struct Agent {
    to_kernel: UnboundedSender<Inbound>,
    to_standby: UnboundedSender<InternalServiceRequest>,
    /// The page's network hints; the service's supervisors watch a clone.
    hints: NetworkHints,
    awaiting_start: RefCell<
        Option<(
            UnboundedReceiver<Inbound>,
            UnboundedReceiver<InternalServiceRequest>,
        )>,
    >,
}

impl Agent {
    fn receive(&self, data: JsValue) {
        // A MessagePort cannot pass through serde: `start` carries the WebRTC bridge's port
        // beside its config, and it is taken off before the envelope is parsed.
        let rtc_port = take_rtc_port(&data);
        match serde_wasm_bindgen::from_value::<PageToAgent>(data) {
            Ok(PageToAgent::Start { config }) => match self.awaiting_start.borrow_mut().take() {
                Some((from_page, handovers)) => wasm_bindgen_futures::spawn_local(run(
                    config,
                    rtc_port,
                    from_page,
                    handovers,
                    self.hints.clone(),
                )),
                None => fatal("the agent was started twice".into()),
            },
            Ok(PageToAgent::Frame { data }) => {
                let payload = serde_json::from_str::<InternalServicePayload>(&data)
                    .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err));
                if self.to_kernel.send(payload).is_err() {
                    fatal("the agent's service has stopped".into());
                }
            }
            Ok(PageToAgent::Handover { request }) => {
                if self.to_standby.send(*request).is_err() {
                    fatal(
                        "only a standby answers handover messages; an active agent takes frames"
                            .into(),
                    );
                }
            }
            Ok(PageToAgent::NetworkHint { reason }) => {
                citadel_sdk::logging::info!(target: "citadel::supervisor", "the page reports a possible network change: {reason:?}");
                self.hints.notify(reason.change());
            }
            Err(err) => fatal(format!("a message outside the envelope: {err}")),
        }
    }
}

/// The `rtc_port` field, removed from `data` (a `start` message), if it has one.
fn take_rtc_port(data: &JsValue) -> Option<MessagePort> {
    let key = JsValue::from_str("rtc_port");
    let port = js_sys::Reflect::get(data, &key).ok()?;
    let _ = js_sys::Reflect::delete_property(data.dyn_ref()?, &key);
    port.dyn_into::<MessagePort>().ok()
}

/// The configured WebRTC host. `page_host` needs the port the page sent; `none` refuses one, so
/// a page and a config that disagree fail start-up instead of picking one silently.
fn rtc_host(webrtc: WebRtc, rtc_port: Option<MessagePort>) -> Result<Arc<dyn RtcHost>, String> {
    match (webrtc, rtc_port) {
        (WebRtc::PageHost, Some(port)) => Ok(Arc::new(crate::rtc_bridge::PortRtcHost::new(port))),
        (WebRtc::PageHost, None) => {
            Err("webrtc is page_host, but start carried no rtc_port".into())
        }
        (WebRtc::None, None) => Ok(Arc::new(NoRtcHost)),
        (WebRtc::None, Some(_)) => Err("webrtc is none, but start carried an rtc_port".into()),
    }
}

/// Take over the worker's messages, replaying `early` (posted while the module loaded).
#[wasm_bindgen]
pub fn attach(early: js_sys::Array) {
    std::panic::set_hook(Box::new(|info| fatal(format!("panic: {info}"))));
    crate::console::install(LevelFilter::INFO);

    let (to_kernel, from_page) = unbounded_channel();
    let (to_standby, handovers) = unbounded_channel();
    let agent = Rc::new(Agent {
        to_kernel,
        to_standby,
        hints: NetworkHints::default(),
        awaiting_start: RefCell::new(Some((from_page, handovers))),
    });
    for data in early.iter() {
        agent.receive(data);
    }
    let handler = Closure::<dyn FnMut(MessageEvent)>::new(move |event: MessageEvent| {
        agent.receive(event.data())
    });
    scope().set_onmessage(Some(handler.as_ref().unchecked_ref()));
    // The handler lives as long as the worker.
    handler.forget();
}

/// Inside a LocalSet, as every node runs: the service spawns its tasks (with
/// `citadel_io::spawn`, which is `spawn_local` on wasm) before the node has its own.
async fn run(
    config: AgentConfig,
    rtc_port: Option<MessagePort>,
    from_page: UnboundedReceiver<Inbound>,
    handovers: UnboundedReceiver<InternalServiceRequest>,
    hints: NetworkHints,
) {
    let served = LocalSet::new()
        .run_until(serve(config, rtc_port, from_page, handovers, hints))
        .await;
    let reason = match served {
        Ok(()) => "the agent stopped".to_string(),
        Err(reason) => reason,
    };
    fatal(reason);
}

async fn serve(
    config: AgentConfig,
    rtc_port: Option<MessagePort>,
    from_page: UnboundedReceiver<Inbound>,
    handovers: UnboundedReceiver<InternalServiceRequest>,
    hints: NetworkHints,
) -> Result<(), String> {
    let config = config.resolve()?;
    let Some(backend) = crate::worker_role::admit(&config, handovers).await? else {
        return Ok(());
    };
    let rtc_host = rtc_host(config.webrtc, rtc_port)?;
    let (to_page, mut for_page) = unbounded_channel::<InternalServicePayload>();
    let io = WorkerPortInterface::new(to_page, from_page, scope().location().origin());
    let staged = BrowserTransferRoot::at(PathBuf::from(STAGED));
    // This agent holds the store's lock, so uploads and fetched copies in it are a stopped
    // agent's. Failing to clear them costs space, not the agent.
    if let Err(err) = clear_leftovers(&backend, &staged).await {
        citadel_sdk::logging::warn!(target: "citadel", "[in-page agent] leftover files were not removed: {err}");
    }
    let service = CitadelWorkspaceService::<_, StackedRatchet>::new(
        io,
        SERVER_RECONNECT,
        staged,
        // A page has no system to open a file in: this launcher refuses, and says so.
        citadel_internal_service::SystemLauncher::shared(),
        config.server_certificate,
        config.tenant_hosts.clone(),
    )
    .with_supervisor(AGENT_SUPERVISOR)
    // A worker has no route socket: the page forwards what the browser knows instead.
    .with_network_hints(hints)
    // Each session's device messenger: it publishes the device's mailbox key at sign-in, and
    // lists the devices of the accounts this one sends to (ILM's roster).
    .with_messenger(AGENT_MESSENGER)?;
    let service = match config.store.keeps_sessions() {
        true => service.with_kept_sessions(Arc::new(BrowserShelf::beside(&backend)?)),
        false => service,
    };

    let mut builder = NodeBuilder::default();
    builder.with_client_config(WasmClientConfig {
        // A server given as ip:port is dialled at ws://ip:port, which only a
        // `self_signed_accepted` config permits; `required` dials wss:// URLs only.
        use_tls: false,
        endpoint: None,
        pre_built_stream: None,
        rtc_host,
        // The WebSocket alone until the in-page agent learns servers' WebTransport routes (R6).
        webtransport: None,
    });
    citadel_internal_service::agent_node::configure(
        &mut builder,
        &service,
        &config.stun_servers,
        config.direct_path,
        backend,
        citadel_internal_service::agent_node::NO_WEBTRANSPORT_UNTIL_THE_EDGE,
    )
    .await?;
    let node = builder.build(service).map_err(|err| err.to_string())?;

    wasm_bindgen_futures::spawn_local(async move {
        while let Some(payload) = for_page.recv().await {
            match serde_json::to_string(&payload) {
                Ok(data) => post(&AgentToPage::Frame { data }),
                Err(err) => {
                    citadel_sdk::logging::error!(target: "citadel", "[in-page agent] unserialisable response: {err}")
                }
            }
        }
    });

    post(&AgentToPage::Ready);
    node.await.map(|_| ()).map_err(|err| err.to_string())
}
