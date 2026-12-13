//! The pump must stop the moment its socket does, and say how (the close code), so the page's
//! "Reconnecting" timing starts at the real moment. It used to wait for the page's next
//! outgoing frame: a stream that ended only disabled its select arm while the outgoing one
//! stayed pending, and the close event was never read.
//!
//! The socket's ends are in-memory streams and sinks; the connector's channels are the real
//! tokio ones. Each case is polled once (`now_or_never`): a pump that has everything it needs
//! to stop must stop on that poll, with no timer to wait on.

use super::{PumpChannels, PumpEnd, pump_frames};
use citadel_io::tokio::sync::{mpsc, oneshot};
use futures::{FutureExt, StreamExt, stream};
use std::cell::RefCell;
use ws_stream_wasm::{CloseEvent, WsEvent, WsMessage};

const FRAME: &str = r#"{"Response":{"ConnectionManagementSuccess":{"cid":0,"request_id":null,"message":"Orphan mode enabled for connection"}}}"#;

/// The connector's ends, kept alive by the caller: a dropped sender would end the pump for
/// another reason.
struct Connector {
    _sink_tx: mpsc::UnboundedSender<citadel_internal_service_types::InternalServicePayload>,
    stream_rx: mpsc::UnboundedReceiver<
        std::io::Result<citadel_internal_service_types::InternalServicePayload>,
    >,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

fn channels() -> (PumpChannels, Connector) {
    let (sink_tx, sink_rx) = mpsc::unbounded_channel();
    let (stream_tx, stream_rx) = mpsc::unbounded_channel();
    let (shutdown_tx, shutdown_rx) = oneshot::channel();
    (
        PumpChannels {
            sink_rx,
            stream_tx,
            shutdown_rx,
        },
        Connector {
            _sink_tx: sink_tx,
            stream_rx,
            shutdown_tx: Some(shutdown_tx),
        },
    )
}

fn closed(code: u16, was_clean: bool) -> WsEvent {
    WsEvent::Closed(CloseEvent {
        code,
        reason: String::new(),
        was_clean,
    })
}

#[test]
fn a_close_event_stops_the_pump_at_once_with_its_code() {
    let (ch, _connector) = channels();
    let end = pump_frames(
        futures::sink::drain(),
        stream::pending(),
        stream::iter([closed(1006, false)]),
        ch,
        &|_| (),
    )
    .now_or_never();
    assert_eq!(
        end,
        Some(PumpEnd::Closed {
            code: 1006,
            clean: false
        })
    );
}

#[test]
fn a_stream_that_ends_stops_the_pump_at_once_while_the_page_sends_nothing() {
    let (ch, _connector) = channels();
    let end = pump_frames(
        futures::sink::drain(),
        stream::empty(),
        stream::pending(),
        ch,
        &|_| (),
    )
    .now_or_never();
    assert_eq!(end, Some(PumpEnd::StreamEnded));
}

#[test]
fn a_stream_that_ends_takes_the_code_of_a_close_event_already_there() {
    let (ch, _connector) = channels();
    let end = pump_frames(
        futures::sink::drain(),
        stream::empty(),
        stream::iter([closed(1001, true)]),
        ch,
        &|_| (),
    )
    .now_or_never();
    assert_eq!(
        end,
        Some(PumpEnd::Closed {
            code: 1001,
            clean: true
        })
    );
}

#[test]
fn frames_flow_while_the_socket_is_open() {
    let (ch, mut connector) = channels();
    let incoming = stream::iter([WsMessage::Text(FRAME.to_string())]).chain(stream::pending());
    let end = pump_frames(
        futures::sink::drain(),
        incoming,
        stream::pending(),
        ch,
        &|_| (),
    )
    .now_or_never();
    assert_eq!(end, None, "an open socket keeps pumping");
    assert!(
        matches!(connector.stream_rx.try_recv(), Ok(Ok(_))),
        "the frame reached the connector"
    );
}

#[test]
fn a_deliberate_teardown_is_a_shutdown_not_a_death() {
    let (ch, mut connector) = channels();
    connector.shutdown_tx.take().map(|tx| tx.send(()));
    let end = pump_frames(
        futures::sink::drain(),
        stream::pending(),
        stream::pending(),
        ch,
        &|_| (),
    )
    .now_or_never();
    assert_eq!(end, Some(PumpEnd::Shutdown));
}

#[test]
fn a_binary_frame_is_said_and_skipped() {
    let (ch, _connector) = channels();
    let said: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let incoming = stream::iter([WsMessage::Binary(vec![1])]).chain(stream::pending());
    let end = pump_frames(
        futures::sink::drain(),
        incoming,
        stream::pending(),
        ch,
        &|s| said.borrow_mut().push(s.to_string()),
    )
    .now_or_never();
    assert_eq!(end, None);
    assert_eq!(
        said.into_inner(),
        vec!["Received binary message (not supported)".to_string()]
    );
}

#[test]
fn the_reason_carries_the_code_the_page_reads() {
    assert_eq!(
        PumpEnd::Closed {
            code: 1006,
            clean: false
        }
        .reason(),
        "WebSocket closed with code 1006 (not clean)"
    );
}
