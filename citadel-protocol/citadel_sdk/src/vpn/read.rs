//! `read` (docs/plans/vpn/02-pipelines.md §2.1): a client's tunnel. [`open`] asks the exit until
//! it grants or refuses; the caller plans the OS from the grant, then [`read`] carries packets
//! both ways until something ends it. What the member wants may change meanwhile ([`Wishes`]).

use super::link::{Budget, Room};
use super::send::{send_frame, send_packet};
use super::wishes::Wishes;
use super::Ended;
use bytes::BytesMut;
use citadel_io::time::{sleep_until, Instant};
use citadel_vpn::ip::addresses;
use citadel_vpn::{
    CloseReason, Frame, Grant, Opening, OpeningEvent, Packet, PacketSink, PacketSource, Reassembler,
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

/// What `event` makes of a tunnel that is open: `Err` ends it. The exit is told of an end it does
/// not know.
async fn after<K: PacketSink + Budget>(event: OpeningEvent, exit: &mut K) -> Result<(), Ended> {
    Err(match event {
        OpeningEvent::Records(says) => {
            log::debug!(target: "citadel", "vpn: of this member the exit keeps {says:?} from now on");
            return Ok(());
        }
        OpeningEvent::KeepsMore(says) => {
            if let Err(why) = send_frame(exit, &Frame::Close(CloseReason::Stopped)).await {
                log::debug!(target: "citadel", "vpn: the exit was not told that its grant is not used: {why:?}");
            }
            Ended::KeepsMore(says)
        }
        OpeningEvent::Granted(grant) => Ended::GrantChanged(grant),
        OpeningEvent::Refused(reason) => Ended::Refused(reason),
        OpeningEvent::Closed(reason) => Ended::Closed(reason),
    })
}

/// Asks for what `wishes` say every half second until the exit answers (04 §4.4).
pub async fn open<S: PacketSource, K: PacketSink + Budget>(
    citadel: &mut (S, K),
    mut wishes: Wishes,
) -> Result<Grant, Ended> {
    let start = Instant::now();
    let mut opening = Opening::new(wishes.now(), start.elapsed());
    loop {
        opening.change(wishes.now(), start.elapsed());
        if let Some(ask) = opening.poll(start.elapsed()) {
            send_frame(&mut citadel.1, &ask).await?;
        }
        let due = opening.next_due().unwrap_or_default();
        citadel_io::tokio::select! {
            frame = next_frame(&mut citadel.0) => {
                match opening.on_frame(&frame?, start.elapsed()) {
                    Some(OpeningEvent::Granted(grant)) => return Ok(grant),
                    Some(event) => after(event, &mut citadel.1).await?,
                    None => {}
                }
            }
            () = wishes.changed() => {}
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

fn still_sends(opening: &mut Opening, wishes: &Wishes, now: Duration) -> bool {
    opening.change(wishes.now(), now);
    opening.may_send()
}

/// Carries packets between the OS device and the exit under `grant`, sending a keep-alive `ask`
/// every twenty seconds. Ends on the first thing that ends it; other addresses or routes end it
/// too. A changed wish does not: from that moment nothing is taken from the device that it lets
/// nobody record, until the exit confirmed it (19 §19.4).
pub async fn read<OS, OK, CS, CK>(
    mut os: (OS, OK),
    mut citadel: (CS, CK),
    mut wishes: Wishes,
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
    let mut opening = Opening::resume(wishes.now(), grant.clone(), now());
    let mut reassembler = Reassembler::default();
    let mut next_id = 0u16;
    loop {
        opening.change(wishes.now(), now());
        wishes.tell(opening.kept());
        if opening.is_silent(now()) {
            return Ended::Silent;
        }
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
            packet = async { room.await; os.0.next().await }, if opening.may_send() => match packet {
                None => Err(Ended::OsEnded),
                Some(Err(err)) => Err(Ended::Io(err)),
                // Taken off the device as the wish changed.
                Some(Ok(_)) if !still_sends(&mut opening, &wishes, now()) => Ok(()),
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
                    Some(event) => after(event, &mut citadel.1).await,
                    None => Ok(()),
                },
            },
            () = wishes.changed() => Ok(()),
            _ = sleep_until(start + due) => Ok(()),
        };
        if let Err(ended) = step {
            return ended;
        }
    }
}
