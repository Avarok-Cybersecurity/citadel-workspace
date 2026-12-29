//! A volunteer route's VPN channel at this end (docs/plans/vpn/08-relay-and-paths.md §8.1),
//! compiled only with the `vpn` feature: the frames it sends on `CHANNEL_TUNNEL_VPN`, on the
//! route's tunnel id, and the room they wait for. A VPN frame that finds the leg past half full
//! waits, as a datagram does on every other path: the sink keeps it and is not ready until it has
//! gone, so the writer's queue holds the rest of a burst (and drops its oldest once full). Half
//! the leg stays the route's own connection's. A frame is shed only when the leg is gone, or
//! after waiting [`WAIT_MOST`] for room.

use super::{count, VpnCarrierDrops};
use bytes::Bytes;
use citadel_io::time::{sleep, Instant};
use citadel_io::tokio::sync::mpsc;
use citadel_io::{error, ErrorCode, NetworkError};
use citadel_types::proto::volunteer::frame::{encode_tunnel_on, CHANNEL_TUNNEL_VPN};
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{ready, Context, Poll};
use std::time::Duration;

/// What the release scan finds in a build whose volunteer routes carry VPN, and must not find in
/// one without (docs/plans/vpn/09-build-flag.md §9.4): read whenever a channel is opened.
const MARKER: &str = "citadel-vpn-surface:volunteer-vpn-channel";

/// How many VPN packets wait for their reader before newer ones are shed, as a socket sheds.
const VPN_BACKLOG: usize = 1024;

/// Where this end's VPN frames leave: its leg to the volunteer.
pub(crate) trait VpnOutlet: Send + Sync + std::fmt::Debug {
    fn send(&self, frame: Bytes) -> std::io::Result<()>;
    /// Bytes the leg holds unsent now, and the most it holds; `None` while there is no leg.
    fn backlog(&self) -> Option<(usize, usize)>;
}

/// This end of a volunteer route's VPN channel.
pub(crate) struct VpnChannelEnd {
    tid: u32,
    outlet: Arc<dyn VpnOutlet>,
    /// The VPN channel's frames as they arrive, their header removed.
    inbound: mpsc::Receiver<Bytes>,
    /// The route's agreed inner MTU: no larger VPN packet leaves.
    mtu: usize,
}

impl VpnChannelEnd {
    /// The channel of tunnel end `tid`, sending through `outlet`, no packet larger than `mtu`;
    /// and where its arriving frames are handed in.
    pub(crate) fn open(
        tid: u32,
        outlet: Arc<dyn VpnOutlet>,
        mtu: usize,
    ) -> (mpsc::Sender<Bytes>, Self) {
        let _ = std::hint::black_box(MARKER);
        let (tx, inbound) = mpsc::channel(VPN_BACKLOG);
        let end = Self {
            tid,
            outlet,
            inbound,
            mtu,
        };
        (tx, end)
    }

    /// Its sending half, and its arriving frames.
    pub(super) fn split(self) -> (VpnOut, mpsc::Receiver<Bytes>) {
        (VpnOut::new(self.tid, self.outlet, self.mtu), self.inbound)
    }
}

/// How often a waiting frame looks for room again: the leg says nothing as it drains.
const RETRY: Duration = Duration::from_millis(2);
/// The longest a frame waits for room before it is shed (docs/plans/vpn/08-relay-and-paths.md
/// §8.1, "Room": a frame that finds the leg past half full waits, and is dropped once its queue
/// is full or the leg is gone). This bounds the wait for a leg that is still there but no longer
/// drains, which the queue alone would never end.
pub(super) const WAIT_MOST: Duration = Duration::from_millis(250);

enum Room {
    Fits,
    Full,
    Gone,
}

pub(super) struct VpnOut {
    tid: u32,
    outlet: Arc<dyn VpnOutlet>,
    mtu: usize,
    /// The frame that found no room, and since when.
    waiting: Option<(Bytes, Instant)>,
    retry: Option<Pin<Box<citadel_io::tokio::time::Sleep>>>,
}

impl VpnOut {
    fn new(tid: u32, outlet: Arc<dyn VpnOutlet>, mtu: usize) -> Self {
        Self {
            tid,
            outlet,
            mtu,
            waiting: None,
            retry: None,
        }
    }

    fn room(&self) -> Room {
        match self.outlet.backlog() {
            None => Room::Gone,
            Some((held, most)) if held * 2 <= most => Room::Fits,
            Some(_) => Room::Full,
        }
    }

    pub(super) fn start(
        &mut self,
        packet: Bytes,
        drops: &VpnCarrierDrops,
    ) -> Result<(), NetworkError> {
        if packet.len() > self.mtu {
            return Err(error!(
                ErrorCode::UdpDatagramTooLarge,
                packet.len(),
                self.mtu
            ));
        }
        let mut frame = Vec::new();
        encode_tunnel_on(CHANNEL_TUNNEL_VPN, self.tid, &packet, &mut frame);
        if self
            .waiting
            .replace((frame.into(), Instant::now()))
            .is_some()
        {
            count(&drops.shed);
        }
        Ok(())
    }

    /// Ready once no frame waits: it went, or was shed.
    pub(super) fn poll_waiting(
        &mut self,
        cx: &mut Context<'_>,
        drops: &VpnCarrierDrops,
    ) -> Poll<()> {
        loop {
            let Some((frame, since)) = self.waiting.take() else {
                return Poll::Ready(());
            };
            match self.room() {
                Room::Fits => {
                    if self.outlet.send(frame).is_err() {
                        count(&drops.shed);
                    }
                }
                Room::Full if since.elapsed() < WAIT_MOST => {
                    self.waiting = Some((frame, since));
                    let retry = self.retry.get_or_insert_with(|| Box::pin(sleep(RETRY)));
                    ready!(retry.as_mut().poll(cx));
                    self.retry = None;
                }
                Room::Full | Room::Gone => count(&drops.shed),
            }
        }
    }
}
