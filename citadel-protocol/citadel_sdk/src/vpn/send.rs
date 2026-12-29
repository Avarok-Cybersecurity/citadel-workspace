//! Sending frames toward a peer, split to the end's live budget.

use super::link::Budget;
use super::Ended;
use bytes::BytesMut;
use citadel_vpn::{outbound, CloseReason, Frame, OutboundError, Packet, PacketSink};
use futures::SinkExt;

/// Sends one frame.
pub(super) async fn send_frame<K: PacketSink + Budget>(
    sink: &mut K,
    frame: &Frame,
) -> Result<(), Ended> {
    let _ = sink.budget().map_err(Ended::PathRefused)?;
    sink.send(Packet(BytesMut::from(&frame.encode()[..])))
        .await
        .map_err(Ended::Io)
}

/// Sends one IP packet as the fewest frames the sink's budget allows. Too wide even for four:
/// the peer is told `PathTooNarrow` and the pipeline ends.
pub(super) async fn send_packet<K: PacketSink + Budget>(
    sink: &mut K,
    packet: Packet,
    next_id: &mut u16,
) -> Result<(), Ended> {
    let budget = sink.budget().map_err(Ended::PathRefused)?;
    match outbound(packet.0.freeze(), budget, *next_id) {
        Ok(frames) => {
            if frames.len() > 1 {
                *next_id = next_id.wrapping_add(1);
            }
            for frame in &frames {
                send_frame(sink, frame).await?;
            }
            Ok(())
        }
        Err(OutboundError::PathTooNarrow { budget, packet }) => {
            send_frame(sink, &Frame::Close(CloseReason::PathTooNarrow)).await?;
            Err(Ended::PathTooNarrow { budget, packet })
        }
    }
}
