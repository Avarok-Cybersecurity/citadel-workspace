//! Miscellaneous Utilities for Citadel Protocol
//!
//! This module provides various utility types and functions used throughout the
//! Citadel Protocol implementation. It includes thread-safe containers, network
//! utilities, and resource management tools.
//!
//! # Features
//!
//! - Thread-safe data structures
//! - Network utility functions
//! - Resource management tools
//! - Protocol type definitions
//!
//! # Important Notes
//!
//! - Supports both single and multi-threaded operation
//! - Ensures proper resource cleanup
//! - Maintains thread safety guarantees
//!
//! # Related Components
//!
//! - `proto/node.rs`: Network node implementation
//! - `proto/session.rs`: Session management
//! - `kernel/mod.rs`: Kernel implementation
//! - `error.rs`: Error handling

use crate::proto::misc::direct_frame_writer::DirectFrameWriter;
use citadel_io::tokio::io::AsyncRead;
use citadel_io::tokio_util::codec::FramedRead;
use citadel_stream::CitadelStream;
use primary_frame::{PrimaryFrameDecoder, MAX_PRIMARY_FRAME_LEN};

pub mod citadel_stream;
#[cfg(all(test, not(target_family = "wasm")))]
mod citadel_stream_tests;
pub(crate) mod datagram_backlog;
pub mod direct_frame_writer;
#[cfg(all(test, not(target_family = "wasm")))]
mod direct_frame_writer_tests;
pub mod dual_cell;
pub mod dual_late_init;
pub mod dual_rwlock;
pub mod frame_sink;
#[cfg(all(test, not(target_family = "wasm")))]
mod frame_sink_quic_tests;
#[cfg(all(test, not(target_family = "wasm")))]
mod frame_sink_tests;
#[cfg(all(test, not(target_family = "wasm")))]
mod frame_sink_transport_tests;
pub mod lock_holder;
pub mod panic_future;
pub mod primary_frame;
#[cfg(all(test, not(target_family = "wasm")))]
mod primary_frame_tests;
pub mod session_security_settings;

/// `citadel_wire` returns `anyhow::Error`. Converting it with `err.to_string()`
/// destroys the errno AND the kind, so callers cannot distinguish
/// "address in use" from "permission denied", or a connect timeout from a
/// refusal, without parsing English. The underlying `io::Error` is still in the
/// anyhow chain — recover it, and fall back to `fallback` only for errors that
/// genuinely did not originate from the OS.
#[cfg(not(target_family = "wasm"))]
pub(crate) fn io_error_from_anyhow(
    err: anyhow::Error,
    fallback: std::io::ErrorKind,
) -> std::io::Error {
    match err.downcast::<std::io::Error>() {
        Ok(io_err) => io_err,
        Err(other) => std::io::Error::new(fallback, other.to_string()),
    }
}

#[cfg(not(target_family = "wasm"))]
pub(crate) mod accept_loop;
pub(crate) mod c2s_punch;
pub(crate) mod c2s_rearm;
pub mod datagram_carriage;
pub(crate) mod early_accept;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod family_race;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod hole_punch_crypt;
pub mod local_rebind;
#[cfg(not(target_family = "wasm"))]
pub mod native_bind;
#[cfg(all(test, not(target_family = "wasm")))]
mod native_bind_tests;
#[cfg(not(target_family = "wasm"))]
pub mod native_config;
#[cfg(not(target_family = "wasm"))]
pub mod native_connect;
#[cfg(not(target_family = "wasm"))]
pub mod native_io;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod native_io_platform;
#[cfg(not(target_family = "wasm"))]
mod native_rtc;
#[cfg(not(target_family = "wasm"))]
mod native_rtc_stream;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod native_twin_ports;
#[cfg(not(target_family = "wasm"))]
pub mod native_upgrade;
#[cfg(not(target_family = "wasm"))]
pub mod native_websocket;
#[cfg(not(target_family = "wasm"))]
pub mod native_webtransport;
#[cfg(all(test, not(target_family = "wasm")))]
mod native_webtransport_tests;
#[cfg(not(target_family = "wasm"))]
pub mod native_ws_connect;
#[cfg(not(target_family = "wasm"))]
pub mod native_ws_transport;
#[cfg(not(target_family = "wasm"))]
pub mod native_wt_connect;
#[cfg(not(target_family = "wasm"))]
pub(crate) mod native_wt_endpoint;
#[cfg(all(test, not(target_family = "wasm")))]
mod native_wt_split_settings_tests;
#[cfg(not(target_family = "wasm"))]
pub mod net;
#[cfg(not(target_family = "wasm"))]
pub mod pair_seat;
// The SDK's own pair relay, for its tests and the SDK's integration tests; never shipped.
#[cfg(all(any(test, feature = "localhost-testing"), not(target_family = "wasm")))]
pub mod pair_test_relay;
pub(crate) mod platform_ops;
pub(crate) mod route_race;
#[cfg(all(test, not(target_family = "wasm")))]
mod route_race_tests;
#[cfg(any(target_family = "wasm", test))]
pub(crate) mod rtc_candidates;
#[cfg(all(test, not(target_family = "wasm")))]
mod rtc_candidates_tests;
pub(crate) mod server_endpoint_store;
pub(crate) mod server_listener_store;
pub(crate) mod session_datagram_probe;
#[cfg(all(test, not(target_family = "wasm")))]
mod stream_conformance;
#[cfg(all(test, not(target_family = "wasm")))]
mod stream_conformance_tests;
pub(crate) mod threading;
pub mod udp_internal_interface;
pub(crate) mod udp_outbound_queue;
pub(crate) mod udp_over_stream;
pub(crate) mod udp_replant;
pub(crate) mod udp_restored;
pub(crate) mod udp_session_loader;
pub(crate) mod udp_session_tasks;
pub(crate) mod wall_clock;
#[cfg(not(target_family = "wasm"))]
pub mod web_edge;
#[cfg(all(test, not(target_family = "wasm")))]
mod web_edge_tests;
pub mod ws_ping;
// StateContainer lock-contention profiling. Compiled only under the opt-in `lock-profiling` feature;
// the `inner_state!`/`inner_mut_state!` macros feed it. Diagnostics/benches only.
#[cfg(feature = "lock-profiling")]
pub mod lock_profiling;

mod one_packet;
#[cfg(target_family = "wasm")]
pub mod serverless;
#[cfg(target_family = "wasm")]
pub mod signaling;
#[cfg(target_family = "wasm")]
pub mod signaling_firebase;
#[cfg(target_family = "wasm")]
pub(crate) mod wasm_config;
#[cfg(target_family = "wasm")]
pub mod wasm_io;
#[cfg(target_family = "wasm")]
pub(crate) mod wasm_listener;
#[cfg(target_family = "wasm")]
pub(crate) mod wasm_p2p;
#[cfg(target_family = "wasm")]
pub(crate) mod wasm_promise;
#[cfg(target_family = "wasm")]
pub(crate) mod wasm_rtc;
#[cfg(target_family = "wasm")]
pub(crate) mod wasm_rtc_channel;
#[cfg(target_family = "wasm")]
mod wasm_rtc_end;
#[cfg(target_family = "wasm")]
pub mod wasm_rtc_host;
#[cfg(target_family = "wasm")]
pub mod wasm_rtc_page;
#[cfg(target_family = "wasm")]
mod wasm_rtc_route;
#[cfg(target_family = "wasm")]
pub mod wasm_stream;
#[cfg(target_family = "wasm")]
pub(crate) mod wasm_stream_dc;
#[cfg(target_family = "wasm")]
pub mod wasm_stream_wt;
#[cfg(target_family = "wasm")]
pub(crate) mod wasm_wt_dial;
pub use one_packet::{read_one_packet_as_framed, write_one_packet};

/// The copy-free writer half of a split primary stream (see [`DirectFrameWriter`]).
pub type PrimaryStreamWriter<S> = DirectFrameWriter<<S as CitadelStream>::WriteHalf>;
/// The length-delimited reader half of a split primary stream.
pub type PrimaryStreamReader<S> = FramedRead<<S as CitadelStream>::ReadHalf, PrimaryFrameDecoder>;

/// The primary stream's frame reader over `io`. The writer in `direct_frame_writer.rs` writes
/// the same frames (see [`primary_frame`]).
fn primary_stream_reader<Io: AsyncRead>(io: Io) -> FramedRead<Io, PrimaryFrameDecoder> {
    FramedRead::new(io, PrimaryFrameDecoder::new(MAX_PRIMARY_FRAME_LEN))
}

/// The largest first packet a client reads from a server: a [`net::FirstPacket`] carries at most
/// a domain name (253 bytes) and an address, so 4 KiB is over ten times the largest one.
#[cfg(not(target_family = "wasm"))]
pub const MAX_FIRST_PACKET_LEN: usize = 4 * 1024;

/// Splits a stream into a copy-free direct writer and a length-delimited reader. The
/// writer writes the length frame and body directly to the socket, bypassing the codec
/// encode copy; the reader is a [`PrimaryFrameDecoder`]. The halves are the stream's own when it
/// has independent ones (see [`citadel_stream`]). Dropping the writer gracefully shuts down the
/// write half (TLS close_notify / TCP FIN / QUIC finish).
#[doc(hidden)]
pub fn safe_split_stream<S: CitadelStream>(
    stream: S,
) -> (PrimaryStreamWriter<S>, PrimaryStreamReader<S>) {
    let (read_half, write_half) = stream.into_split();
    let reader = primary_stream_reader(read_half);
    let writer = DirectFrameWriter::new(write_half);
    (writer, reader)
}
