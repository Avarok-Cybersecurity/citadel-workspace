//! `read` (docs/plans/vpn/02-pipelines.md §2.1): a client's tunnel. [`open`] asks the exit until
//! it grants or refuses; the caller plans the OS from the grant, then [`read`] carries packets
//! both ways until something ends it.

use super::link::{Budget, Room};
use super::send::{send_frame, send_packet};
use super::Ended;
use bytes::BytesMut;
use citadel_io::time::{sleep_until, Instant};
use citadel_vpn::ip::addresses;
use citadel_vpn::{
    Frame, Grant, Opening, OpeningEvent, Packet, PacketSink, PacketSource, Reassembler, Want,
};
use futures::{SinkExt, StreamExt};
use std::net::IpAddr;
use std::time::Duration;

/// The next frame from the exit; data frames before a grant, and unreadable ones, are skipped.
async fn next_frame<S: PacketSource>(source: &mut S) -> Result<Frame, Ended> {
    loop {
        match source.next().await {
            None => return Err(Ended::CitadelEnded),
            Some(Err(err)) => return Err(Ended::Io(err)),
            Some(Ok(packet)) => match Frame::decode(packet.0.freeze()) {
                Ok(frame) => return Ok(frame),
                Err(err) => log::debug!(target: "citadel", "vpn: an unreadable frame: {err:?}"),
            },
        }
    }
}

fn ended_by(event: OpeningEvent) -> Ended {
    match event {
        OpeningEvent::Granted(grant) => Ended::GrantChanged(grant),
        OpeningEvent::Refused(reason) => Ended::Refused(reason),
        OpeningEvent::Closed(reason) => Ended::Closed(reason),
    }
}

/// Asks for `want` every half second until the exit answers (04 §4.4).
pub async fn open<S: PacketSource, K: PacketSink + Budget>(
    citadel: &mut (S, K),
    want: Want,
) -> Result<Grant, Ended> {
    let start = Instant::now();
    let mut opening = Opening::new(want, start.elapsed());
    loop {
        if let Some(ask) = opening.poll(start.elapsed()) {
            send_frame(&mut citadel.1, &ask).await?;
        }
        let due = opening.next_due().unwrap_or_default();
        citadel_io::tokio::select! {
            frame = next_frame(&mut citadel.0) => {
                if let Some(event) = opening.on_frame(&frame?, start.elapsed()) {
                    return match event {
                        OpeningEvent::Granted(grant) => Ok(grant),
                        other => Err(ended_by(other)),
                    };
                }
            }
            _ = sleep_until(start + due) => {}
        }
    }
}

/// Whether `packet` leaves from an address the exit granted: anything else would be dropped as
/// spoofed there, so it is dropped here.
fn from_granted(grant: &Grant, packet: &[u8]) -> bool {
    match addresses(packet) {
        Some((IpAddr::V4(src), _)) => grant.v4.is_some_and(|(a, _)| a == src),
        Some((IpAddr::V6(src), _)) => grant.v6 == Some(src),
        None => false,
    }
}

/// Carries packets between the OS device and the exit under `grant`, sending a keep-alive `ask`
/// every twenty seconds. Ends on the first thing that ends it; a changed grant ends it too.
pub async fn read<OS, OK, CS, CK>(
    mut os: (OS, OK),
    mut citadel: (CS, CK),
    want: Want,
    grant: Grant,
) -> Ended
where
    OS: PacketSource,
    OK: PacketSink,
    CS: PacketSource,
    CK: PacketSink + Budget + Room,
{
    let start = Instant::now();
    let now = || start.elapsed();
    let mut opening = Opening::new(want, now());
    let _ = opening.on_frame(&Frame::Grant(grant.clone()), now());
    let mut reassembler = Reassembler::default();
    let mut next_id = 0u16;
    loop {
        if let Some(ask) = opening.poll(now()) {
            if let Err(ended) = send_frame(&mut citadel.1, &ask).await {
                return ended;
            }
        }
        // Always some while granted; an hour is a bound that never overflows the clock.
        let due = opening.next_due().unwrap_or(Duration::from_secs(3600));
        // The next packet is taken off the device only once the link has room for it (04 §4.8).
        let room = citadel.1.room();
        let step = citadel_io::tokio::select! {
            packet = async { room.await; os.0.next().await } => match packet {
                None => Err(Ended::OsEnded),
                Some(Err(err)) => Err(Ended::Io(err)),
                Some(Ok(packet)) if from_granted(&grant, &packet.0) => {
                    send_packet(&mut citadel.1, packet, &mut next_id).await
                }
                Some(Ok(_)) => Ok(()),
            },
            frame = next_frame(&mut citadel.0) => match frame {
                Err(ended) => Err(ended),
                Ok(frame @ (Frame::Packet(_) | Frame::Fragment { .. })) => {
                    match reassembler.inbound(frame, now()) {
                        Some(bytes) => os.1.send(Packet(BytesMut::from(&bytes[..]))).await.map_err(Ended::Io),
                        None => Ok(()),
                    }
                }
                Ok(frame) => match opening.on_frame(&frame, now()) {
                    Some(event) => Err(ended_by(event)),
                    None => Ok(()),
                },
            },
            _ = sleep_until(start + due) => Ok(()),
        };
        if let Err(ended) = step {
            return ended;
        }
    }
}
