//! The worker's WebRTC host: `PortRtcHost` implements the SDK's `RtcHost` by asking the page
//! that owns this worker, over a dedicated MessagePort, to hold each `RTCPeerConnection` (a
//! worker has none). The page side is typescript-client/src/transport/rtc-page-host.ts; the
//! messages are `rtc_wire.rs`, the bookkeeping `rtc_core.rs`.
//!
//! Channel bytes cross the port as transferred `ArrayBuffer`s: each is copied once out of (or
//! into) wasm memory, as an in-page channel's are, and never by the port itself.
#![allow(unsafe_code)]

use crate::rtc_core::{Answer, BridgeCore, ChannelEvents, Receivers};
use crate::rtc_wire::{FromPage, ToPage, WireChannel, WireIceServer, WireRole};
use citadel_sdk::prelude::{RtcChannel, RtcChannelEvent, RtcHost, RtcPeer, RtcPeerSpec, RtcRole};
use std::cell::RefCell;
use std::io;
use std::rc::Rc;
use std::task::{Context, Poll};
use std::time::Duration;
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::{MessageEvent, MessagePort};

/// How long the page may take to answer a request. `open` is answered once ICE has connected
/// or failed, which browsers settle well within this.
const PAGE_REPLY_TIMEOUT: Duration = Duration::from_secs(45);

impl ChannelEvents for RtcChannelEvent {
    fn closed() -> Self {
        RtcChannelEvent::Closed
    }
    fn error(reason: String) -> Self {
        RtcChannelEvent::Error(reason)
    }
}

struct Bridge {
    port: MessagePort,
    core: RefCell<BridgeCore<RtcChannelEvent>>,
}

impl Bridge {
    fn post(&self, message: &ToPage) {
        match serde_wasm_bindgen::to_value(message) {
            Ok(value) => {
                if let Err(err) = self.port.post_message(&value) {
                    self.lost(&format!("the WebRTC port refused a message: {err:?}"));
                }
            }
            Err(err) => self.lost(&format!("an unserialisable WebRTC request: {err}")),
        }
    }

    fn lost(&self, reason: &str) {
        web_sys::console::error_1(&format!("[in-page agent] WebRTC bridge: {reason}").into());
        self.core.borrow_mut().fail_all(reason);
    }

    fn receive(&self, data: JsValue) {
        let kind = js_sys::Reflect::get(&data, &"kind".into()).ok();
        let handled = if kind.and_then(|k| k.as_string()).as_deref() == Some("message") {
            self.receive_bytes(&data)
        } else {
            serde_wasm_bindgen::from_value::<FromPage>(data)
                .map_err(|err| format!("a message outside the WebRTC bridge: {err}"))
                .and_then(|message| self.core.borrow_mut().receive(message))
        };
        if let Err(reason) = handled {
            web_sys::console::warn_1(&format!("[in-page agent] WebRTC bridge: {reason}").into());
        }
    }

    fn receive_bytes(&self, data: &JsValue) -> Result<(), String> {
        let field = |name: &str| js_sys::Reflect::get(data, &name.into()).ok();
        let peer = field("peer")
            .and_then(|v| v.as_f64())
            .filter(|p| p.fract() == 0.0 && *p >= 0.0 && *p <= u32::MAX as f64)
            .ok_or("a message without a peer")? as u32;
        let channel: WireChannel = field("channel")
            .and_then(|v| serde_wasm_bindgen::from_value(v).ok())
            .ok_or("a message without a channel")?;
        let buffer: js_sys::ArrayBuffer = field("data")
            .and_then(|v| v.dyn_into().ok())
            .ok_or("a message whose data is not an ArrayBuffer")?;
        let bytes = js_sys::Uint8Array::new(&buffer).to_vec();
        self.core
            .borrow_mut()
            .deliver(peer, channel, RtcChannelEvent::Message(bytes))
    }

    async fn ask(&self, make: impl FnOnce(u32) -> ToPage) -> io::Result<Answer> {
        let (request, reply) = self.core.borrow_mut().request(make);
        self.post(&request);
        match citadel_io::time::timeout(PAGE_REPLY_TIMEOUT, reply).await {
            Ok(Ok(Ok(answer))) => Ok(answer),
            Ok(Ok(Err(refusal))) => Err(refusal.into()),
            Ok(Err(_)) => Err(io::Error::other("the WebRTC bridge dropped the request")),
            Err(_) => Err(io::Error::new(
                io::ErrorKind::TimedOut,
                format!("the page did not answer within {PAGE_REPLY_TIMEOUT:?}"),
            )),
        }
    }
}

/// The SDK's `RtcHost` for a node in a dedicated worker (see the module documentation).
pub(crate) struct PortRtcHost {
    bridge: Rc<Bridge>,
    _listener: Closure<dyn FnMut(MessageEvent)>,
}

// SAFETY: wasm32 is single-threaded; the host never leaves the worker's one thread.
unsafe impl Send for PortRtcHost {}
unsafe impl Sync for PortRtcHost {}

impl PortRtcHost {
    pub(crate) fn new(port: MessagePort) -> Self {
        let bridge = Rc::new(Bridge {
            port,
            core: RefCell::new(BridgeCore::new()),
        });
        let receiver = bridge.clone();
        let listener = Closure::<dyn FnMut(MessageEvent)>::new(move |event: MessageEvent| {
            receiver.receive(event.data())
        });
        bridge
            .port
            .set_onmessage(Some(listener.as_ref().unchecked_ref()));
        Self {
            bridge,
            _listener: listener,
        }
    }
}

impl RtcHost for PortRtcHost {
    fn create_peer(&self, spec: RtcPeerSpec) -> io::Result<Box<dyn RtcPeer>> {
        self.create(spec, false)
    }

    fn create_relay_only_peer(&self, spec: RtcPeerSpec) -> io::Result<Box<dyn RtcPeer>> {
        self.create(spec, true)
    }
}

impl PortRtcHost {
    fn create(&self, spec: RtcPeerSpec, relay_only: bool) -> io::Result<Box<dyn RtcPeer>> {
        let (peer, receivers) = self.bridge.core.borrow_mut().add_peer(spec.unreliable);
        self.bridge.post(&ToPage::Create {
            peer,
            ice_servers: spec
                .ice_servers
                .into_iter()
                .map(|s| WireIceServer {
                    urls: s.urls,
                    username: s.username,
                    credential: s.credential,
                })
                .collect(),
            relay_only,
            role: match spec.role {
                RtcRole::Initiator => WireRole::Initiator,
                RtcRole::Responder => WireRole::Responder,
            },
            unreliable: spec.unreliable,
            gather_deadline_ms: u32::try_from(spec.gather_deadline.as_millis())
                .map_err(|_| io::Error::other("the ICE gathering deadline is too long"))?,
        });
        Ok(Box::new(crate::rtc_bridge_peer::PortPeer::new(
            PeerGuard {
                bridge: self.bridge.clone(),
                peer,
            },
            receivers,
        )))
    }
}

/// The page's peer connection: closed there once the peer and all its channels are dropped.
pub(crate) struct PeerGuard {
    bridge: Rc<Bridge>,
    pub(crate) peer: u32,
}

impl Drop for PeerGuard {
    fn drop(&mut self) {
        self.bridge.core.borrow_mut().remove_peer(self.peer);
        self.bridge.post(&ToPage::Close { peer: self.peer });
    }
}

impl PeerGuard {
    pub(crate) async fn ask(&self, make: impl FnOnce(u32) -> ToPage) -> io::Result<Answer> {
        self.bridge.ask(make).await
    }

    pub(crate) fn post(&self, message: &ToPage) {
        self.bridge.post(message)
    }

    /// Sends `bytes` as a new ArrayBuffer whose ownership moves to the page.
    pub(crate) fn send(&self, channel: WireChannel, bytes: &[u8]) -> io::Result<()> {
        let buffer = js_sys::Uint8Array::from(bytes).buffer();
        let message = js_sys::Object::new();
        let set = |key: &str, value: &JsValue| js_sys::Reflect::set(&message, &key.into(), value);
        let channel = serde_wasm_bindgen::to_value(&channel)
            .map_err(|err| io::Error::other(err.to_string()))?;
        set("op", &"send".into())
            .and_then(|_| set("peer", &self.peer.into()))
            .and_then(|_| set("channel", &channel))
            .and_then(|_| set("data", &buffer))
            .and_then(|_| {
                let transfer = js_sys::Array::of1(&buffer);
                self.bridge
                    .port
                    .post_message_with_transferable(&message, &transfer)
            })
            .map_err(|e| io::Error::new(io::ErrorKind::BrokenPipe, format!("{e:?}")))
    }

    /// Counts a datagram the page was given; see [`FromPage::Sent`].
    pub(crate) fn gave_datagram(&self) {
        self.bridge.core.borrow_mut().room.sent(self.peer);
    }

    pub(crate) fn poll_room(&self, cx: &mut Context<'_>) -> Poll<()> {
        self.bridge
            .core
            .borrow_mut()
            .room
            .poll(self.peer, cx.waker())
    }
}

pub(crate) type PeerReceivers = Receivers<RtcChannelEvent>;

pub(crate) fn channel(
    guard: Rc<PeerGuard>,
    wire: WireChannel,
    events: tokio::sync::mpsc::UnboundedReceiver<RtcChannelEvent>,
) -> RtcChannel {
    RtcChannel {
        sender: Rc::new(crate::rtc_bridge_peer::PortChannelSender::new(guard, wire)),
        events,
    }
}
