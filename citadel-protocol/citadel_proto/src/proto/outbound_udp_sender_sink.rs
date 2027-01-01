//! [`OutboundUdpSender`] as a `Sink`: each item one datagram, on the lane that waits.
use super::{OutboundUdpSender, UdpQueueItem};
use crate::error::NetworkError;
use crate::proto::misc::datagram_backlog::DatagramLane;
use crate::proto::packet::packet_flags;
use bytes::BytesMut;
use citadel_io::{error, ErrorCode};
use futures::task::{Context, Poll};
use futures::Sink;
use std::pin::Pin;

impl Sink<BytesMut> for OutboundUdpSender {
    type Error = NetworkError;

    fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.sender)
            .poll_ready(cx)
            .map_err(|err| NetworkError::generic(err.to_string()))
    }

    fn start_send(mut self: Pin<&mut Self>, item: BytesMut) -> Result<(), Self::Error> {
        let max = self.max_payload_len();
        if item.len() > max {
            return Err(error!(ErrorCode::UdpDatagramTooLarge, item.len(), max));
        }
        let level = self.security_level;
        self.backlog.of(DatagramLane::Waits).added();
        Pin::new(&mut self.sender)
            .start_send(UdpQueueItem {
                cmd_aux: packet_flags::cmd::aux::udp::STREAM,
                level,
                lane: DatagramLane::Waits,
                payload: item,
            })
            .map_err(|err| NetworkError::generic(err.to_string()))
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.sender)
            .poll_flush(cx)
            .map_err(|err| NetworkError::generic(err.to_string()))
    }

    fn poll_close(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.sender)
            .poll_close(cx)
            .map_err(|err| NetworkError::generic(err.to_string()))
    }
}
