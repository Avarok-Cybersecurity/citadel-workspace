//! The pipelines' boundary (docs/plans/vpn/02-pipelines.md §2.1): a packet, where packets come
//! from, where they go, and the exit's egress. The ends implement these; everything between is a
//! pure transform. Tests use an in-memory source and sink.

use bytes::BytesMut;
use futures_core::Stream;
use futures_sink::Sink;
use std::io;

/// One IP packet, version 4 or 6, as the OS handed it over.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Packet(pub BytesMut);

/// Packets arriving: from the OS on a client, from the egress on an exit, from the Citadel
/// stream on either.
pub trait PacketSource: Stream<Item = io::Result<Packet>> + Unpin + Send {}
impl<T: Stream<Item = io::Result<Packet>> + Unpin + Send> PacketSource for T {}

/// Packets leaving.
pub trait PacketSink: Sink<Packet, Error = io::Error> + Unpin + Send {}
impl<T: Sink<Packet, Error = io::Error> + Unpin + Send> PacketSink for T {}

/// The exit's egress: what it is given goes out; what comes back is yielded.
pub trait Serve {
    type Requests: PacketSink;
    type Responses: PacketSource;
    fn split(self) -> (Self::Requests, Self::Responses);
}
