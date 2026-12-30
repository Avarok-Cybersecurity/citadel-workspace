//! A UDP proxy with the call lab's knobs (citadel-internal-service-wasm-agent/e2e/call-lab/net/
//! knobs.sh), for a machine whose own network must not be touched: what a network does to
//! datagrams, on loopback, changeable while they flow. [`super::link_kill::link_delay`] is its TCP
//! sibling. Each client gets its own socket towards the upstream, as behind a NAT.
//!
//! It decides evenly, not randomly, so that a test counts exactly: `loss_pct` 25 loses every
//! fourth datagram. It cannot stand between two peers that find each other's own addresses, only
//! before a server they are told of (a TURN relay, say).

use citadel_io::tokio;
use citadel_io::tokio::net::UdpSocket;
use citadel_io::tokio::sync::watch;
use std::collections::{hash_map::Entry, HashMap};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::time::Instant;

/// IPv4 and UDP headers: the lab's MTU counts them, a socket does not see them.
const HEADERS: usize = 28;
/// How much a rate limit queues before it drops, as in the lab.
const QUEUE: Duration = Duration::from_millis(200);

/// What happens to the datagrams of each direction.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Knobs {
    pub udp: bool,
    pub loss_pct: u32,
    /// `None` is no limit.
    pub rate_kbit: Option<u32>,
    pub delay: Duration,
    /// Every second datagram is this much later than the ones beside it.
    pub jitter: Duration,
    pub mtu: usize,
}

impl Knobs {
    /// Does nothing to what passes.
    pub const OPEN: Self = Self {
        udp: true,
        loss_pct: 0,
        rate_kbit: None,
        delay: Duration::ZERO,
        jitter: Duration::ZERO,
        mtu: 1500,
    };
}

/// One direction's decisions, apart from the sockets.
#[derive(Default)]
struct Direction {
    lost: u32,
    seen: u64,
    /// When the rate limit has sent everything it took so far.
    busy_until: Option<Instant>,
}

impl Direction {
    /// When a datagram of `len` bytes that came at `now` leaves; `None` if it never does.
    fn leaves_at(&mut self, knobs: &Knobs, len: usize, now: Instant) -> Option<Instant> {
        if !knobs.udp || len + HEADERS > knobs.mtu {
            return None;
        }
        self.lost += knobs.loss_pct;
        if self.lost >= 100 {
            self.lost -= 100;
            return None;
        }
        let mut sent = now;
        if let Some(kbit) = knobs.rate_kbit {
            let start = self.busy_until.map_or(now, |busy| busy.max(now));
            if start - now > QUEUE {
                return None;
            }
            let bits = (len + HEADERS) as f64 * 8.0;
            sent = start + Duration::from_secs_f64(bits / (f64::from(kbit) * 1_000.0));
            self.busy_until = Some(sent);
        }
        self.seen += 1;
        let jitter = if self.seen.is_multiple_of(2) {
            knobs.jitter
        } else {
            Duration::ZERO
        };
        Some(sent + knobs.delay + jitter)
    }
}

pub struct UdpProxy {
    pub addr: SocketAddr,
    knobs: watch::Sender<Knobs>,
}

impl UdpProxy {
    /// Forwards datagrams to `upstream`, and its answers back, through `knobs`.
    pub async fn start(upstream: SocketAddr, knobs: Knobs) -> Self {
        let front = Arc::new(UdpSocket::bind("127.0.0.1:0").await.unwrap());
        let addr = front.local_addr().unwrap();
        let (knobs, now) = watch::channel(knobs);
        drop(tokio::spawn(async move {
            let mut clients: HashMap<SocketAddr, Arc<UdpSocket>> = HashMap::new();
            let mut up = Direction::default();
            let mut buf = vec![0u8; 65_535];
            loop {
                // A closed client's port-unreachable surfaces here, and is not this socket's end.
                let Ok((len, client)) = front.recv_from(&mut buf).await else {
                    if now.has_changed().is_err() {
                        return;
                    }
                    continue;
                };
                if let Entry::Vacant(place) = clients.entry(client) {
                    let back = Arc::new(UdpSocket::bind("127.0.0.1:0").await.unwrap());
                    back.connect(upstream).await.unwrap();
                    let answers = (back.clone(), front.clone(), now.clone());
                    drop(tokio::spawn(async move {
                        let (back, front, now) = answers;
                        let mut down = Direction::default();
                        let mut buf = vec![0u8; 65_535];
                        while let Ok(len) = back.recv(&mut buf).await {
                            let leaves = down.leaves_at(&now.borrow(), len, Instant::now());
                            send_at(leaves, buf[..len].to_vec(), front.clone(), Some(client));
                        }
                    }));
                    place.insert(back);
                }
                let leaves = up.leaves_at(&now.borrow(), len, Instant::now());
                send_at(leaves, buf[..len].to_vec(), clients[&client].clone(), None);
            }
        }));
        Self { addr, knobs }
    }

    /// Changes the network under whatever flows.
    pub fn set(&self, knobs: Knobs) {
        self.knobs.send_replace(knobs);
    }
}

fn send_at(at: Option<Instant>, bytes: Vec<u8>, socket: Arc<UdpSocket>, to: Option<SocketAddr>) {
    let Some(at) = at else { return };
    drop(tokio::spawn(async move {
        tokio::time::sleep_until(at).await;
        // Refused means the receiver closed its socket: a datagram nobody waits for.
        let _ = match to {
            Some(to) => socket.send_to(&bytes, to).await,
            None => socket.send(&bytes).await,
        };
    }));
}
