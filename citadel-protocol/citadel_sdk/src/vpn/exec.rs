//! `exec` (docs/plans/vpn/02-pipelines.md §2.1): an exit. Each client's frames are answered
//! (`opening`), reassembled, admitted and counted before they reach the egress; each response is
//! mapped to its client, counted and split to that client's live budget. What the meter passed
//! is recorded per member per day, and per connection for exactly those whose grant says so
//! ([`super::records`]); a tunnel whose connections cannot be written ends
//! (19-connection-records.md §19.8).

use super::link::Budget;
use super::open_tunnels::OpenTunnels;
use super::records::{Kept, Recording};
use super::Ended;
use bytes::BytesMut;
use citadel_io::time::Instant;
use citadel_vpn::ip::addresses;
use citadel_vpn::{
    ExitTable, Frame, Meter, Packet, PacketSink, PacketSource, Reassembler, Serve, ServerOffer,
    Standing, Way,
};
use futures::stream::{self, BoxStream, SelectAll};
use futures::{SinkExt, StreamExt};
use std::collections::HashMap;
use std::io;

mod clients;
use clients::{Client, Clients};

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
    /// Whether the clients that follow the exit's setting are recorded, each time that changes.
    pub records_by_default: BoxStream<'static, bool>,
}

type Arrival = (u64, u64, Option<io::Result<Packet>>);

/// Runs the exit until the egress ends. A client leaves when its stream ends. What cannot be sent
/// to it is lost, as a datagram may be: its path may not carry VPN now and may again, and its ends
/// move to a newer channel. The clients stream ending only stops new clients.
pub async fn exec<C, S, K, V>(
    mut joined: C,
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
    let days = policy.offer.records.days;
    let mut writing = citadel_io::time::interval(recording.every);
    let mut recording_connections = citadel_io::time::interval(recording.connections.every);
    let mut records_by_default = policy.records_by_default;
    let mut clients = Clients {
        table: ExitTable::new(policy.offer, policy.block_internal),
        open: policy.open,
        kept: Kept::new(recording, days),
        live: HashMap::new(),
    };
    let mut arrivals: SelectAll<BoxStream<'static, Arrival>> = SelectAll::new();
    let mut joining = true;
    let mut joins: u64 = 0;
    loop {
        citadel_io::tokio::select! {
            _ = writing.tick() => clients.kept.write_finished(),
            _ = recording_connections.tick() => {
                clients.kept.write_connections();
                clients.end_unrecordable().await;
            }
            () = clients.kept.answered() => clients.end_unrecordable().await,
            Some(on) = records_by_default.next() => clients.records_by_default(on).await,
            client = joined.next(), if joining => match client {
                None => joining = false,
                Some(c) => {
                    let cid = c.cid;
                    joins += 1;
                    let this = joins;
                    let ends = stream::once(async move { (cid, this, None) });
                    arrivals.push(c.source.map(move |p| (cid, this, Some(p))).chain(ends).boxed());
                    let client = Client { joined: this, standing: c.standing, sink: c.sink, reassembler: Reassembler::default(), next_id: 0 };
                    clients.join(cid, client);
                }
            },
            Some((cid, this, arrival)) = arrivals.next() => {
                let Some(client) = clients.live.get_mut(&cid).filter(|c| c.joined == this) else { continue };
                let frame = match arrival {
                    Some(Ok(packet)) => Frame::decode(packet.0.freeze()),
                    None | Some(Err(_)) => {
                        let _ = clients.live.remove(&cid);
                        continue;
                    }
                };
                match frame {
                    Ok(Frame::Ask(ask)) => clients.answer(cid, ask, now()).await,
                    Ok(frame @ (Frame::Packet(_) | Frame::Fragment { .. })) => {
                        let Some(packet) = client.reassembler.inbound(frame, now()) else { continue };
                        if let Err(refusal) = clients.table.admit(cid, &packet) {
                            log::trace!(target: "citadel", "vpn exit: dropped a packet from {cid}: {refusal:?}");
                            continue;
                        }
                        if !clients.passes(&mut meter, cid, &packet, Way::FromMember, now()) {
                            continue;
                        }
                        if let Err(err) = requests.send(Packet(BytesMut::from(&packet[..]))).await {
                            return Ended::Io(err);
                        }
                    }
                    Ok(Frame::Close(_)) => clients.close(cid),
                    Ok(_) | Err(_) => {}
                }
            },
            response = responses.next() => {
                let packet = match response {
                    None => return Ended::ServeEnded,
                    Some(Err(err)) => return Ended::Io(err),
                    Some(Ok(packet)) => packet,
                };
                let owner = addresses(&packet.0).and_then(|(_, dst)| clients.table.owner_of(dst));
                let Some(cid) = owner.filter(|cid| clients.live.contains_key(cid)) else { continue };
                if !clients.passes(&mut meter, cid, &packet.0, Way::ToMember, now()) {
                    continue;
                }
                clients.respond(cid, packet).await;
            },
        }
    }
}
