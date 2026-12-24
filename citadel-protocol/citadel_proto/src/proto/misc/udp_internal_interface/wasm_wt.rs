//! The browser's WebTransport datagrams (Chrome 97+, Firefox 114+, Safari 26.4+): the unreliable
//! side of the session whose one bidirectional stream carries a C2S link (`wasm_stream_wt`).
//!
//! The datagram size a browser states is trusted only up to a ceiling (`browser_budget`). The
//! reader and writer are taken when the socket is split, so an unsplit socket locks nothing.

use super::browser_budget::budget;
use super::DatagramCitadelSocket;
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

/// The datagrams of one browser WebTransport session.
pub struct WasmWtDatagrams {
    session: Rc<WtSession>,
    duplex: JsValue,
    max: usize,
}

impl WasmWtDatagrams {
    /// `None` when the browser offers this session no datagrams.
    pub(crate) fn new(session: Rc<WtSession>) -> Option<Self> {
        let duplex = session.datagrams();
        if duplex.is_undefined() || duplex.is_null() {
            return None;
        }
        let stated = Reflect::get(&duplex, &"maxDatagramSize".into())
            .ok()?
            .as_f64()?;
        let max = budget(stated)?;
        Some(Self {
            session,
            duplex,
            max,
        })
    }
}

impl DatagramCitadelSocket for WasmWtDatagrams {
    type Sender = WasmWtSink;
    type Receiver = WasmWtStream;

    fn into_split(self) -> (Self::Sender, Self::Receiver) {
        let end = |name: &str, take: &str| {
            Reflect::get(&self.duplex, &name.into())
                .and_then(|side| call(&side, take, &[]))
                .unwrap_or(JsValue::UNDEFINED)
        };
        let sink = WasmWtSink {
            writer: end("writable", "getWriter"),
            ready: None,
            _session: self.session.clone(),
        };
        let stream = WasmWtStream {
            reader: end("readable", "getReader"),
            reading: None,
            ended: false,
            _session: self.session,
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
        Ok(self.max)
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
    writer: JsValue,
    /// The writer's `ready`, awaited while its queue is full.
    ready: Option<Settling>,
    _session: Rc<WtSession>,
}

pub struct WasmWtStream {
    reader: JsValue,
    reading: Option<Settling>,
    ended: bool,
    _session: Rc<WtSession>,
}

fn sink_error(err: std::io::Error) -> NetworkError {
    NetworkError::generic(format!("WebTransport datagram: {err}"))
}

impl Sink<Bytes> for WasmWtSink {
    type Error = NetworkError;

    /// Waits while the writer's queue is full (`desiredSize` at or below zero).
    fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        if self.ready.is_none() {
            let desired = Reflect::get(&self.writer, &"desiredSize".into())
                .ok()
                .and_then(|size| size.as_f64());
            if desired.is_none_or(|size| size > 0.0) {
                return Poll::Ready(Ok(()));
            }
            let ready = Reflect::get(&self.writer, &"ready".into())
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
        drop(promise(&self.writer, "write", &[&chunk]).map_err(sink_error)?);
        Ok(())
    }

    fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }
}

impl Stream for WasmWtStream {
    type Item = Result<(BytesMut, SocketAddr), std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        if self.ended {
            return Poll::Ready(None);
        }
        if self.reading.is_none() {
            let reader = self.reader.clone();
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
