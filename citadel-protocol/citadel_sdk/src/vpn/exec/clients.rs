//! The exit's clients: each answered by the one table, told what changes for it, and recorded as
//! its grant says.

use crate::vpn::link::Budget;
use crate::vpn::open_tunnels::OpenTunnels;
use crate::vpn::records::Kept;
use crate::vpn::send::{send_frame, send_packet};
use crate::vpn::Ended;
use citadel_vpn::{
    Ask, CanRecord, CloseReason, Counted, ExitTable, Frame, Meter, Packet, PacketSink, Reassembler,
    RefuseReason, Standing, Way,
};
use std::collections::HashMap;
use std::time::Duration;

pub(super) struct Client<K> {
    /// Which join this is: a client that joins again replaces its first stream, whose end and
    /// late packets are then not its own.
    pub(super) joined: u64,
    pub(super) standing: Standing,
    pub(super) sink: K,
    pub(super) reassembler: Reassembler,
    pub(super) next_id: u16,
}

/// The exit's clients, and what it holds of each.
pub(super) struct Clients<K> {
    pub(super) table: ExitTable,
    pub(super) open: OpenTunnels,
    pub(super) kept: Kept,
    pub(super) live: HashMap<u64, Client<K>>,
}

impl<K: PacketSink + Budget> Clients<K> {
    pub(super) fn join(&mut self, cid: u64, client: Client<K>) {
        self.table.joined(cid);
        if client.standing != Standing::Served {
            self.close(cid);
        }
        let _ = self.live.insert(cid, client);
    }

    /// `cid`'s tunnel is over: nothing passes, and its open connections end.
    pub(super) fn close(&mut self, cid: u64) {
        self.table.close(cid);
        self.open.closed(cid);
        self.kept.end_connections(cid);
    }

    pub(super) async fn answer(&mut self, cid: u64, ask: Ask, now: Duration) {
        let Some(client) = self.live.get_mut(&cid) else {
            return;
        };
        // Half a packet of an earlier tunnel is not completed by this one's.
        if !self.table.is_open(cid) {
            client.reassembler = Reassembler::default();
        }
        let can_record = self.kept.can_record(cid);
        let answer = self
            .table
            .answer(cid, ask, client.standing, can_record, now);
        let Some(answer) = answer else { return };
        match &answer {
            Frame::Grant(_) => self.open.granted(cid),
            _ => self.open.closed(cid),
        }
        if !self.table.is_recorded(cid) {
            self.kept.end_connections(cid);
        }
        if answer == Frame::Refuse(RefuseReason::CannotRecord) {
            self.kept.try_again();
        }
        if let Err(why) = send_frame(&mut client.sink, &answer).await {
            log::debug!(target: "citadel", "vpn exit: {cid}'s ask is not answered now: {why:?}");
        }
    }

    /// Sends `cid` a response from the internet.
    pub(super) async fn respond(&mut self, cid: u64, packet: Packet) {
        let Some(client) = self.live.get_mut(&cid) else {
            return;
        };
        match send_packet(&mut client.sink, packet, &mut client.next_id).await {
            Ok(()) => {}
            // The client was told, and may ask again on a wider path.
            Err(Ended::PathTooNarrow { .. }) => self.close(cid),
            Err(why) => {
                log::trace!(target: "citadel", "vpn exit: a response to {cid} is lost: {why:?}");
            }
        }
    }

    /// Whether `packet` crosses for `cid`, which has a grant, within the exit's limit.
    pub(super) fn passes(
        &mut self,
        meter: &mut Meter,
        cid: u64,
        packet: &[u8],
        way: Way,
        now: Duration,
    ) -> bool {
        meter.count(cid, packet.len(), now) == Counted::Pass
            && self
                .kept
                .carry(cid, packet, way, self.table.is_recorded(cid))
    }

    /// Ends each tunnel whose connections cannot be recorded, and says why.
    pub(super) async fn end_unrecordable(&mut self) {
        for cid in self.table.recorded() {
            if self.kept.can_record(cid) != CanRecord::No {
                continue;
            }
            self.close(cid);
            self.tell(cid, &Frame::Close(CloseReason::CannotRecord))
                .await;
        }
    }

    /// The exit's setting for records changed: whoever follows it is told.
    pub(super) async fn records_by_default(&mut self, on: bool) {
        for (cid, news) in self.table.records_by_default(on) {
            self.kept.end_connections(cid);
            if !self.table.is_open(cid) {
                self.open.closed(cid);
            }
            self.tell(cid, &news).await;
        }
    }

    async fn tell(&mut self, cid: u64, frame: &Frame) {
        let Some(client) = self.live.get_mut(&cid) else {
            return;
        };
        if let Err(lost) = send_frame(&mut client.sink, frame).await {
            log::debug!(target: "citadel", "vpn exit: {cid} was not told of a change: {lost:?}");
        }
    }
}
