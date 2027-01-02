//! The browser's WebTransport datagrams (Chrome 97+, Firefox 114+, Safari 26.4+): the unreliable
//! side of the session whose one bidirectional stream carries a C2S link (`wasm_stream_wt`).
//!
//! Offered only in an engine on `WT_DATAGRAM_ENGINES`, at the fixed `BROWSER_DATAGRAM_BUDGET`
//! whatever the browser states (`browser_datagrams`). The duplex's reader and writer are taken
//! once and shared by the probe, its echo and the channel.

use super::browser_datagrams::{engine_takes_wt_datagrams, BROWSER_DATAGRAM_BUDGET};
use super::DatagramCitadelSocket;
use crate::proto::misc::udp_internal_interface::UdpSink;
use crate::proto::misc::wasm_promise::settle;
use crate::proto::misc::wasm_stream_wt::{call, js_error, WtSession};
use bytes::{Bytes, BytesMut};
use citadel_io::NetworkError;
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use futures::{Sink, Stream};
use js_sys::{Promise, Reflect, Uint8Array};
use std::future::Future;
use std::net::SocketAddr;
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Context, Poll};
use wasm_bindgen::{JsCast, JsValue};

/// A page has no socket addresses; the channel reports the unspecified one, as WebRTC's does.
const NO_ADDR: SocketAddr =
    SocketAddr::new(std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED), 0);

type Settling = Pin<Box<dyn Future<Output = Result<JsValue, JsValue>>>>;

/// The duplex's two ends, held for as long as any handle on the datagrams lives.
struct Ends {
    reader: JsValue,
    writer: JsValue,
    _session: Rc<WtSession>,
}

/// The datagrams of one browser WebTransport session.
pub struct WasmWtDatagrams {
    ends: Rc<Ends>,
}

/// Whether this page's engine is one whose datagrams were measured.
fn engine_allowed() -> bool {
    let agent = Reflect::get(&js_sys::global(), &"navigator".into())
        .and_then(|navigator| Reflect::get(&navigator, &"userAgent".into()))
        .ok()
        .and_then(|agent| agent.as_string())
        .unwrap_or_default();
    engine_takes_wt_datagrams(&agent)
}

/// The duplex's writable end: `createWritable()` where the browser has it (WebKit), else the
/// one `writable`.
fn writable(duplex: &JsValue) -> Result<JsValue, JsValue> {
    let create = Reflect::get(duplex, &"createWritable".into())?;
    match create.is_function() {
        true => call(duplex, "createWritable", &[]),
        false => Reflect::get(duplex, &"writable".into()),
    }
}

impl WasmWtDatagrams {
    /// `None` when the browser offers this session no datagrams, or its engine is not allowed.
    pub(crate) fn new(session: Rc<WtSession>) -> Option<Self> {
        if !engine_allowed() {
            return None;
        }
        let duplex = session.datagrams();
        if duplex.is_undefined() || duplex.is_null() {
            return None;
        }
        let readable = Reflect::get(&duplex, &"readable".into()).ok()?;
        let reader = call(&readable, "getReader", &[]).ok()?;
        let writer = call(&writable(&duplex).ok()?, "getWriter", &[]).ok()?;
        let ends = Ends {
            reader,
            writer,
            _session: session,
        };
        Some(Self {
            ends: Rc::new(ends),
        })
    }

    /// Sends one datagram as it is, outside any channel (the pre-connect's probe).
    pub(crate) fn send_raw(&self, datagram: &[u8]) -> bool {
        let chunk: JsValue = Uint8Array::from(datagram).into();
        promise(&self.ends.writer, "write", &[&chunk]).is_ok()
    }

    /// The next datagram as it is; `None` once the session has ended.
    pub(crate) async fn recv_raw(&self) -> Option<Vec<u8>> {
        let result = promise(&self.ends.reader, "read", &[]).ok()?.await.ok()?;
        let done = Reflect::get(&result, &"done".into()).ok()?.as_bool();
        if done != Some(false) {
            return None;
        }
        let value = Reflect::get(&result, &"value".into()).ok()?;
        Some(Uint8Array::new(&value).to_vec())
    }

    /// Another handle on the same session's datagrams, for the probe's echo.
    pub(crate) fn echoer(&self) -> Self {
        Self {
            ends: self.ends.clone(),
        }
    }
}

impl DatagramCitadelSocket for WasmWtDatagrams {
    type Sender = WasmWtSink;
    type Receiver = WasmWtStream;

    fn into_split(self) -> (Self::Sender, Self::Receiver) {
        let sink = WasmWtSink {
            ends: self.ends.clone(),
            ready: None,
        };
        let stream = WasmWtStream {
            ends: self.ends,
            reading: None,
            ended: false,
        };
        (sink, stream)
    }

    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        Ok(NO_ADDR)
    }

    fn peer_addr(&self) -> TargettedSocketAddr {
        TargettedSocketAddr::new_invariant(NO_ADDR)
    }

    fn max_datagram_len(&self) -> Result<usize, NetworkError> {
        Ok(BROWSER_DATAGRAM_BUDGET)
    }

    /// QUIC keeps its own path alive.
    fn needs_manual_ka(&self) -> bool {
        false
    }
}

fn promise(target: &JsValue, method: &str, args: &[&JsValue]) -> std::io::Result<Settling> {
    let promise: Promise = call(target, method, args)
        .and_then(|value| value.dyn_into())
        .map_err(|e| js_error(method, e))?;
    Ok(Box::pin(settle(promise)))
}

pub struct WasmWtSink {
    ends: Rc<Ends>,
    /// The writer's `ready`, awaited while its queue is full.
    ready: Option<Settling>,
}

pub struct WasmWtStream {
    ends: Rc<Ends>,
    reading: Option<Settling>,
    ended: bool,
}

fn sink_error(err: std::io::Error) -> NetworkError {
    NetworkError::generic(format!("WebTransport datagram: {err}"))
}

impl Sink<Bytes> for WasmWtSink {
    type Error = NetworkError;

    /// Waits while the writer's queue is full (`desiredSize` at or below zero).
    fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        if self.ready.is_none() {
            let desired = Reflect::get(&self.ends.writer, &"desiredSize".into())
                .ok()
                .and_then(|size| size.as_f64());
            if desired.is_none_or(|size| size > 0.0) {
                return Poll::Ready(Ok(()));
            }
            let ready = Reflect::get(&self.ends.writer, &"ready".into())
                .and_then(|ready| ready.dyn_into::<Promise>())
                .map_err(|e| sink_error(js_error("ready", e)))?;
            self.ready = Some(Box::pin(settle(ready)));
        }
        let ready = self.ready.as_mut().expect("set above");
        let settled = std::task::ready!(ready.as_mut().poll(cx));
        self.ready = None;
        Poll::Ready(
            settled
                .map(|_| ())
                .map_err(|e| sink_error(js_error("ready", e))),
        )
    }

    /// Hands the datagram to the browser. Its promise is left to settle on its own: a datagram
    /// the browser drops is lost, as on any other datagram path.
    fn start_send(self: Pin<&mut Self>, item: Bytes) -> Result<(), Self::Error> {
        let chunk: JsValue = Uint8Array::from(&item[..]).into();
        drop(promise(&self.ends.writer, "write", &[&chunk]).map_err(sink_error)?);
        Ok(())
    }

    fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }
}

/// The writer's queue is the browser's: nothing overtakes in it.
impl UdpSink for WasmWtSink {}

impl Stream for WasmWtStream {
    type Item = Result<(BytesMut, SocketAddr), std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        if self.ended {
            return Poll::Ready(None);
        }
        if self.reading.is_none() {
            let reader = self.ends.reader.clone();
            match promise(&reader, "read", &[]) {
                Ok(reading) => self.reading = Some(reading),
                Err(err) => {
                    self.ended = true;
                    return Poll::Ready(Some(Err(err)));
                }
            }
        }
        let reading = self.reading.as_mut().expect("set above");
        let settled = std::task::ready!(reading.as_mut().poll(cx));
        self.reading = None;
        let Ok(result) = settled else {
            self.ended = true;
            return Poll::Ready(None);
        };
        let done = Reflect::get(&result, &"done".into()).map(|d| d.as_bool() == Some(true));
        if done.unwrap_or(true) {
            self.ended = true;
            return Poll::Ready(None);
        }
        let value = Reflect::get(&result, &"value".into()).unwrap_or(JsValue::UNDEFINED);
        let datagram = BytesMut::from(&Uint8Array::new(&value).to_vec()[..]);
        Poll::Ready(Some(Ok((datagram, NO_ADDR))))
    }
}
