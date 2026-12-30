//! Runs a peer connection: moves datagrams between [`Paths`] and [`Connection`], and messages
//! between the connection and its channels, until either end is done.

use std::io;
use std::net::SocketAddr;
use std::time::{Duration, Instant};

use citadel_io::tokio;
use citadel_io::tokio::sync::{mpsc, watch};

use super::super::turn_relay::RelayChoice;
use super::super::webrtc_types::{RtcChannelKind, RtcRoute};
use super::channel::ChannelPort;
use super::connection::{Connection, Step};
use super::paths::{Arrived, Paths};
use super::restart::{Pending, Restart};

pub(super) struct Driver {
    pub(super) connection: Connection,
    pub(super) paths: Paths,
    pub(super) reliable: ChannelPort,
    /// `None` when the peers agreed on no datagrams.
    pub(super) unreliable: Option<ChannelPort>,
    pub(super) route: watch::Sender<Option<InUse>>,
    /// The peer the relay has been given a channel to.
    pub(super) relayed_to: Option<SocketAddr>,
    pub(super) restarts: mpsc::UnboundedReceiver<Restart>,
    pub(super) pending: Pending,
}

/// The route a connection is on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct InUse {
    pub(super) route: RtcRoute,
    /// This end's relay, when the route starts there.
    pub(super) relay: RelayChoice,
    /// Where this end's packets go first: the peer, its relay, or this end's relay server.
    pub(super) first_hop: Option<SocketAddr>,
}

/// How long a connection this side is done with waits for the peer to have all of it.
const LINGER: Duration = Duration::from_secs(5);

/// What the connection takes on its unreliable channel now.
struct Takes {
    paced: bool,
    others: bool,
}

/// The next datagram it takes, a paced one first; `None` once their sender is gone. Never, while
/// it takes none or there is no channel.
async fn next(port: &mut Option<ChannelPort>, takes: Takes) -> Option<Vec<u8>> {
    let Some(ChannelPort {
        outbound, paced, ..
    }) = port
    else {
        return std::future::pending().await;
    };
    let paced = async {
        match paced {
            Some(paced) => paced.recv().await,
            None => None,
        }
    };
    tokio::select! {
        biased;
        Some(datagram) = paced, if takes.paced => Some(datagram),
        datagram = outbound.recv(), if takes.others => datagram,
        else => std::future::pending().await,
    }
}

enum Flushed {
    Until(Instant),
    Ended,
}

/// Who ended the connection.
enum End {
    Here,
    Peer,
}

impl Driver {
    pub(super) async fn run(mut self) {
        let ended = match self.carry().await {
            // The channel's user is gone, but not before what it wrote has arrived.
            Ok(End::Here) => match tokio::time::timeout(LINGER, self.settle()).await {
                Ok(settled) => settled,
                Err(_) => Ok(()),
            },
            Ok(End::Peer) => Ok(()),
            Err(err) => Err(err),
        };
        if let Err(err) = ended {
            log::warn!(target: "citadel", "[WebRTC] the connection failed: {err}");
        }
        self.connection.close();
        let _ = self.flush().await;
    }

    async fn carry(&mut self) -> io::Result<End> {
        let mut held: Option<Vec<u8>> = None;
        loop {
            let Flushed::Until(deadline) = self.flush().await? else {
                return Ok(End::Peer);
            };
            if let Some(message) = held.take() {
                match self.connection.send(RtcChannelKind::Reliable, &message)? {
                    true => continue,
                    false => held = Some(message),
                }
            }
            let now = Instant::now();
            let takes = Takes {
                others: self.connection.takes_datagrams(now),
                paced: self.connection.takes_paced(now),
            };
            tokio::select! {
                // Arrivals first: what they acknowledge makes room for what waits.
                biased;
                arrived = self.paths.recv() => self.take(arrived?),
                _ = tokio::time::sleep_until(deadline.into()) => self.connection.tick(Instant::now())?,
                Some(restart) = self.restarts.recv() => self.restart(restart),
                datagram = next(&mut self.unreliable, takes) => match datagram {
                    Some(datagram) => { let _ = self.connection.send_datagram(Instant::now(), &datagram); }
                    None => self.unreliable = None,
                },
                message = self.reliable.outbound.recv(), if held.is_none() => match message {
                    Some(message) => held = Some(message),
                    None => return Ok(End::Here),
                },
            }
        }
    }

    async fn settle(&mut self) -> io::Result<()> {
        loop {
            let Flushed::Until(deadline) = self.flush().await? else {
                return Ok(());
            };
            if self.connection.delivered() {
                return Ok(());
            }
            tokio::select! {
                arrived = self.paths.recv() => self.take(arrived?),
                _ = tokio::time::sleep_until(deadline.into()) => self.connection.tick(Instant::now())?,
            }
        }
    }

    fn take(&mut self, arrived: Arrived) {
        self.connection.receive(Instant::now(), arrived);
    }

    /// Does everything the connection wants done now.
    async fn flush(&mut self) -> io::Result<Flushed> {
        loop {
            match self.connection.poll()? {
                Step::Wait(deadline) => return Ok(Flushed::Until(deadline)),
                Step::Ended => return Ok(Flushed::Ended),
                Step::Send(transmit) => {
                    self.paths.send(&transmit).await;
                    let peer = self.connection.route.relayed_to();
                    if peer != self.relayed_to {
                        self.relayed_to = peer;
                        self.paths.bind(peer);
                    }
                    self.say_moved();
                }
                Step::Opened(kind) => {
                    self.route.send_replace(self.in_use());
                    if let Some(port) = self.port(kind) {
                        port.opened();
                    }
                }
                Step::Message(RtcChannelKind::Reliable, message) => {
                    self.reliable.deliver(message).await
                }
                Step::Message(RtcChannelKind::Unreliable, message) => {
                    if let Some(port) = self.port(RtcChannelKind::Unreliable) {
                        port.deliver_or_shed(message);
                    }
                }
                // The primary stream's end is the connection's.
                Step::Closed(RtcChannelKind::Reliable) => return Ok(Flushed::Ended),
                Step::Closed(RtcChannelKind::Unreliable) => {
                    if let Some(port) = self.port(RtcChannelKind::Unreliable) {
                        port.closed();
                    }
                }
            }
        }
    }

    /// Says the route again when ICE has moved it: the first pair to answer is often a relay's,
    /// and a better one follows. Nothing is said before a channel opened.
    fn say_moved(&self) {
        if self.route.borrow().is_none() {
            return;
        }
        let now = self.in_use();
        self.route.send_if_modified(|said| {
            let moved = now.is_some() && *said != now;
            if moved {
                *said = now;
            }
            moved
        });
    }

    fn in_use(&self) -> Option<InUse> {
        let route = &self.connection.route;
        let relay = match route.relayed_to() {
            Some(_) => self.paths.relay_choice(),
            None => RelayChoice::default(),
        };
        Some(InUse {
            route: route.kind()?,
            relay,
            first_hop: route.sends_to().or_else(|| self.paths.relay_server()),
        })
    }

    fn port(&mut self, kind: RtcChannelKind) -> Option<&mut ChannelPort> {
        match kind {
            RtcChannelKind::Reliable => Some(&mut self.reliable),
            RtcChannelKind::Unreliable => self.unreliable.as_mut(),
        }
    }
}
