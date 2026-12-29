//! `exec` (docs/plans/vpn/02-pipelines.md §2.1): an exit. Each client's frames are answered
//! (`opening`), reassembled, admitted and counted before they reach the egress; each response is
//! mapped to its client, counted and split to that client's live budget. What the meter passed
//! is recorded per member per day ([`super::records`]).

use super::link::Budget;
use super::open_tunnels::OpenTunnels;
use super::records::{Kept, Recording};
use super::send::{send_frame, send_packet};
use super::Ended;
use bytes::BytesMut;
use citadel_io::time::Instant;
use citadel_vpn::ip::addresses;
use citadel_vpn::{
    Counted, ExitTable, Frame, Meter, Packet, PacketSink, PacketSource, Reassembler, Serve,
    ServerOffer, Standing,
};
use futures::stream::{self, BoxStream, SelectAll};
use futures::{SinkExt, StreamExt};
use std::collections::HashMap;
use std::io;

/// One client of the exit: its authenticated CID, how it stands with the offer (the caller's
/// check), and its connection's VPN ends.
pub struct ClientStream<S, K> {
    pub cid: u64,
    pub standing: Standing,
    pub source: S,
    pub sink: K,
}

/// The exit's policy: what it offers, whether internal destinations are refused (07 §7.6), and
/// who is told which clients have a tunnel. All explicit: nothing here has a default.
pub struct ExecPolicy {
    pub offer: ServerOffer,
    pub block_internal: bool,
    pub open: OpenTunnels,
}

struct Client<K> {
    /// Which join this is: a client that joins again replaces its first stream, whose end and
    /// late packets are then not its own.
    joined: u64,
    standing: Standing,
    sink: K,
    reassembler: Reassembler,
    next_id: u16,
}

type Arrival = (u64, u64, Option<io::Result<Packet>>);

/// Runs the exit until the egress ends. A client leaves when its stream ends. What cannot be sent
/// to it is lost, as a datagram may be: its path may not carry VPN now and may again, and its ends
/// move to a newer channel. The clients stream ending only stops new clients.
pub async fn exec<C, S, K, V>(
    mut clients: C,
    serve: V,
    policy: ExecPolicy,
    recording: Recording,
) -> Ended
where
    C: futures::Stream<Item = ClientStream<S, K>> + Unpin,
    S: PacketSource + 'static,
    K: PacketSink + Budget,
    V: Serve,
{
    let start = Instant::now();
    let now = || start.elapsed();
    let (mut requests, mut responses) = serve.split();
    let mut meter = Meter::new(policy.offer.limit, now());
    let mut table = ExitTable::new(policy.offer, policy.block_internal);
    let open = policy.open;
    let mut live: HashMap<u64, Client<K>> = HashMap::new();
    let mut arrivals: SelectAll<BoxStream<'static, Arrival>> = SelectAll::new();
    let mut joining = true;
    let mut joins: u64 = 0;
    let mut writing = citadel_io::time::interval(recording.every);
    let mut kept = Kept::new(recording);
    loop {
        citadel_io::tokio::select! {
            _ = writing.tick() => kept.write_finished(),
            client = clients.next(), if joining => match client {
                None => joining = false,
                Some(c) => {
                    let cid = c.cid;
                    joins += 1;
                    if c.standing != Standing::Served {
                        table.close(cid);
                        open.closed(cid);
                    }
                    let joined = joins;
                    let ends = stream::once(async move { (cid, joined, None) });
                    arrivals.push(c.source.map(move |p| (cid, joined, Some(p))).chain(ends).boxed());
                    let client = Client { joined, standing: c.standing, sink: c.sink, reassembler: Reassembler::default(), next_id: 0 };
                    let _ = live.insert(cid, client);
                }
            },
            Some((cid, joined, arrival)) = arrivals.next() => {
                let Some(client) = live.get_mut(&cid).filter(|c| c.joined == joined) else { continue };
                let frame = match arrival {
                    Some(Ok(packet)) => Frame::decode(packet.0.freeze()),
                    None | Some(Err(_)) => {
                        let _ = live.remove(&cid);
                        continue;
                    }
                };
                match frame {
                    Ok(Frame::Ask(want)) => {
                        // Half a packet of an earlier tunnel is not completed by this one's.
                        if !table.is_open(cid) {
                            client.reassembler = Reassembler::default();
                        }
                        let answer = table.answer(cid, want, client.standing, now());
                        match answer {
                            Frame::Grant(_) => open.granted(cid),
                            _ => open.closed(cid),
                        }
                        if let Err(why) = send_frame(&mut client.sink, &answer).await {
                            log::debug!(target: "citadel", "vpn exit: {cid}'s ask is not answered now: {why:?}");
                        }
                    }
                    Ok(frame @ (Frame::Packet(_) | Frame::Fragment { .. })) => {
                        let Some(packet) = client.reassembler.inbound(frame, now()) else { continue };
                        if let Err(refusal) = table.admit(cid, &packet) {
                            log::trace!(target: "citadel", "vpn exit: dropped a packet from {cid}: {refusal:?}");
                            continue;
                        }
                        if meter.count(cid, packet.len(), now()) != Counted::Pass {
                            continue;
                        }
                        kept.count(cid, packet.len());
                        if let Err(err) = requests.send(Packet(BytesMut::from(&packet[..]))).await {
                            return Ended::Io(err);
                        }
                    }
                    Ok(Frame::Close(_)) => {
                        table.close(cid);
                        open.closed(cid);
                    }
                    Ok(_) | Err(_) => {}
                }
            },
            response = responses.next() => {
                let packet = match response {
                    None => return Ended::ServeEnded,
                    Some(Err(err)) => return Ended::Io(err),
                    Some(Ok(packet)) => packet,
                };
                let owner = addresses(&packet.0).and_then(|(_, dst)| table.owner_of(dst));
                let Some((cid, client)) = owner.and_then(|cid| Some((cid, live.get_mut(&cid)?))) else { continue };
                if meter.count(cid, packet.0.len(), now()) != Counted::Pass {
                    continue;
                }
                kept.count(cid, packet.0.len());
                match send_packet(&mut client.sink, packet, &mut client.next_id).await {
                    Ok(()) => {}
                    // The client was told, and may ask again on a wider path.
                    Err(Ended::PathTooNarrow { .. }) => {
                        table.close(cid);
                        open.closed(cid);
                    }
                    Err(why) => {
                        log::trace!(target: "citadel", "vpn exit: a response to {cid} is lost: {why:?}");
                    }
                }
            },
        }
    }
}
