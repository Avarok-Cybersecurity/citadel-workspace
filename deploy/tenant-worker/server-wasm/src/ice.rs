//! Relay credentials, minted by the Durable Object.
//!
//! The object passes an object whose `mint(memberId)` returns a Promise of either
//! `{ice_servers: [{urls, username, credential}], expires_at}` or `{unavailable: "<reason>"}`
//! (worker.mjs, control/ice.mjs). The TURN provider's API key stays in the object: this side
//! sees only the short-lived credentials, which the kernel returns over the member's session.
//! `pair(request)` mints one seat of a datagram pair (control/wt/pairs.mjs): `request` is the
//! kernel's `DatagramPairAsk` as JSON, the answer a `DatagramPairGrant` or `{unavailable}`.

use crate::host_promise::{parse, HostPromise};
use citadel_sdk::prelude::async_trait;
use citadel_workspace_server_kernel::kernel::ice_servers::{
    DatagramPairAsk, IceServerGrant, IceServerMember, IceServerSource, IceServersUnavailable,
};
use citadel_workspace_types::datagram_pair::DatagramPairGrant;
use citadel_workspace_types::ice::IceServer;
use citadel_workspace_types::web_transport_route::WebTransportRoute;
use serde::Deserialize;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    /// The object the Durable Object hands in; see the module docs.
    pub type IceHost;

    #[wasm_bindgen(method, catch)]
    fn mint(this: &IceHost, member_id: &str) -> Result<js_sys::Promise, JsValue>;

    /// `null`, or the relay chosen for this member's WebTransport (control/wt-route.mjs).
    #[wasm_bindgen(method, catch, js_name = wtRoute)]
    fn wt_route(this: &IceHost, member_id: &str) -> Result<js_sys::Promise, JsValue>;

    /// One seat of a datagram pair (control/wt/pairs.mjs), for the request as a JS object.
    #[wasm_bindgen(method, catch)]
    fn pair(this: &IceHost, request: &JsValue) -> Result<js_sys::Promise, JsValue>;
}

/// What the host's `pair` Promise resolves to.
#[derive(Deserialize)]
#[serde(untagged)]
enum PairAnswer {
    Granted(DatagramPairGrant),
    Unavailable { unavailable: String },
}

/// What the host's Promise resolves to.
#[derive(Deserialize)]
#[serde(untagged)]
enum HostAnswer {
    Granted {
        ice_servers: Vec<IceServer>,
        expires_at: u64,
    },
    Unavailable {
        unavailable: String,
    },
}

/// Said to the member when the host failed rather than declined; the object logs the detail.
const HOST_FAILED: &str = "the relay service could not be reached";

struct DurableObjectIce(IceHost);

// SAFETY: wasm32 without threads has one thread, and each Durable Object gets its own wasm
// instance (see worker.mjs), so this handle is never reached from another thread or object.
unsafe impl Send for DurableObjectIce {}
unsafe impl Sync for DurableObjectIce {}

/// The kernel's relay-credential source over `host`.
pub fn source(host: IceHost) -> std::sync::Arc<dyn IceServerSource> {
    std::sync::Arc::new(DurableObjectIce(host))
}

impl DurableObjectIce {
    fn promise(&self, member_id: &str) -> Result<HostPromise, String> {
        HostPromise::from_call(self.0.mint(member_id))
    }
}

#[async_trait]
impl IceServerSource for DurableObjectIce {
    async fn mint(
        &self,
        member: &IceServerMember,
    ) -> Result<IceServerGrant, IceServersUnavailable> {
        let failed = |detail: String| {
            web_sys::console::error_1(
                &format!("[tenant] relay credential host failed: {detail}").into(),
            );
            IceServersUnavailable(HOST_FAILED.to_string())
        };
        let promise = self.promise(&member.user_id).map_err(failed)?;
        let answer = promise
            .await
            .map_err(|e| format!("{e:?}"))
            .and_then(|value| parse::<HostAnswer>(&value))
            .map_err(failed)?;
        match answer {
            HostAnswer::Granted {
                ice_servers,
                expires_at,
            } => Ok(IceServerGrant {
                ice_servers,
                expires_at,
            }),
            HostAnswer::Unavailable { unavailable } => Err(IceServersUnavailable(unavailable)),
        }
    }

    /// The host's choice; a host that failed is logged and treated as having none, since the
    /// member is already connected over the WebSocket and loses nothing.
    async fn web_transport_route(&self, member: &IceServerMember) -> Option<WebTransportRoute> {
        let answer = async {
            let promise = HostPromise::from_call(self.0.wt_route(&member.user_id))?;
            let value = promise.await.map_err(|e| format!("{e:?}"))?;
            parse::<Option<WebTransportRoute>>(&value)
        };
        answer.await.unwrap_or_else(|detail: String| {
            web_sys::console::error_1(
                &format!("[tenant] WebTransport route host failed: {detail}").into(),
            );
            None
        })
    }

    /// The host's seat, or why not. A host that failed is logged without the request or the
    /// answer (the answer holds a credential) and told to the member as unreachable.
    async fn datagram_pair(
        &self,
        ask: &DatagramPairAsk,
    ) -> Result<DatagramPairGrant, IceServersUnavailable> {
        let answer = async {
            let text = serde_json::to_string(ask).map_err(|e| e.to_string())?;
            let request = js_sys::JSON::parse(&text).map_err(|e| format!("{e:?}"))?;
            let promise = HostPromise::from_call(self.0.pair(&request))?;
            let value = promise.await.map_err(|e| format!("{e:?}"))?;
            parse::<PairAnswer>(&value).map_err(|_| "the pair answer is malformed".to_string())
        };
        match answer.await {
            Ok(PairAnswer::Granted(grant)) => Ok(grant),
            Ok(PairAnswer::Unavailable { unavailable }) => Err(IceServersUnavailable(unavailable)),
            Err(detail) => {
                web_sys::console::error_1(
                    &format!("[tenant] relay pair host failed: {detail}").into(),
                );
                Err(IceServersUnavailable(HOST_FAILED.to_string()))
            }
        }
    }
}
