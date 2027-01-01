//! A minimal pair relay for the SDK's own tests: a real WebTransport endpoint that keeps the
//! pair relay's contract (deploy/wt-edge `/p/<token>`) in a few dozen lines, because the SDK
//! cannot depend on the edge. A seat is `/p/<pair>-<side>`; each datagram one side sends goes to
//! the other side, unread, if it is no larger than the ceiling; a newer session on a seat closes
//! the older with REPLACED; a side alone for `wait` closes with ALONE; `close_all` closes every
//! session with a code. The end-to-end test against a real edge checks the two agree.

use crate::proto::misc::native_wt_endpoint::ServerEndpoint;
use crate::proto::peer::datagram_pair::lifetime::edge_close_code;
use crate::proto::session_migrate::WebTransportPathTrust;
use citadel_io::tokio;
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use wtransport::{Connection, Identity, ServerConfig};

/// How a test relay behaves.
#[derive(Clone, Copy, Debug)]
pub struct RelayRules {
    /// The largest datagram relayed: the edge's is 1,200.
    pub ceiling: usize,
    /// How long a side may wait alone.
    pub wait: Duration,
    /// Datagrams dropped at the start of each session, as early loss.
    pub drop_first: usize,
}

pub const EDGE_RULES: RelayRules = RelayRules {
    ceiling: 1200,
    wait: Duration::from_secs(30),
    drop_first: 0,
};

const ANY_LOOPBACK_PORT: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0);

type Seats = Arc<Mutex<HashMap<String, (u64, Connection)>>>;

pub struct TestRelay {
    pub addr: SocketAddr,
    pub trust: WebTransportPathTrust,
    seats: Seats,
    relayed: Arc<AtomicUsize>,
}

fn partner_of(seat: &str) -> Option<String> {
    let (pair, side) = seat.rsplit_once('-')?;
    Some(format!("{pair}-{}", if side == "0" { 1 } else { 0 }))
}

impl TestRelay {
    pub fn start(rules: RelayRules) -> Self {
        let identity = Identity::self_signed(["localhost", "127.0.0.1"]).unwrap();
        let hash = *identity.certificate_chain().as_slice()[0].hash().as_ref();
        let config = ServerConfig::builder()
            .with_bind_address(ANY_LOOPBACK_PORT)
            .with_identity(identity)
            .keep_alive_interval(Some(Duration::from_secs(1)))
            .build();
        let endpoint = ServerEndpoint::bind(&config, ANY_LOOPBACK_PORT).unwrap();
        let addr = endpoint.local_addr().unwrap();
        let seats: Seats = Arc::default();
        let held = seats.clone();
        let relayed = Arc::new(AtomicUsize::new(0));
        let counted = relayed.clone();
        tokio::spawn(async move {
            let mut next_id = 0u64;
            while let Some(incoming) = endpoint.accept().await {
                let Ok(request) = incoming.await else {
                    continue;
                };
                let Some(seat) = request.path().strip_prefix("/p/").map(str::to_owned) else {
                    request.forbidden().await;
                    continue;
                };
                let Ok(connection) = request.accept().await else {
                    continue;
                };
                next_id += 1;
                let side = side(
                    seat,
                    next_id,
                    connection,
                    held.clone(),
                    counted.clone(),
                    rules,
                );
                tokio::spawn(side);
            }
        });
        Self {
            addr,
            trust: WebTransportPathTrust::CertificateHashes(vec![hash]),
            seats,
            relayed,
        }
    }

    /// The URL of side `side` of pair `pair`.
    pub fn url(&self, pair: &str, side: u8) -> String {
        format!("https://127.0.0.1:{}/p/{pair}-{side}", self.addr.port())
    }

    /// How many datagrams have been passed from one side to the other.
    pub fn relayed(&self) -> usize {
        self.relayed.load(Ordering::SeqCst)
    }

    /// Closes every session with `code`, as an edge's limits do.
    pub fn close_all(&self, code: u32) {
        for (_, connection) in self.seats.lock().unwrap().values() {
            connection.close(code.into(), b"");
        }
    }
}

async fn side(
    seat: String,
    id: u64,
    connection: Connection,
    seats: Seats,
    relayed: Arc<AtomicUsize>,
    rules: RelayRules,
) {
    if let Some((_, old)) = seats
        .lock()
        .unwrap()
        .insert(seat.clone(), (id, connection.clone()))
    {
        old.close(edge_close_code::REPLACED.into(), b"");
    }
    let partner = partner_of(&seat).unwrap_or_default();
    let partner_now = || seats.lock().unwrap().get(&partner).map(|(_, c)| c.clone());
    let mut dropped = 0;
    let alone_until = tokio::time::Instant::now() + rules.wait;
    loop {
        let alone = partner_now().is_none();
        let datagram = tokio::select! {
            d = connection.receive_datagram() => d,
            _ = tokio::time::sleep_until(alone_until), if alone => {
                connection.close(edge_close_code::ALONE.into(), b"");
                break;
            }
        };
        let Ok(datagram) = datagram else { break };
        if dropped < rules.drop_first {
            dropped += 1;
            continue;
        }
        if datagram.payload().len() > rules.ceiling {
            continue;
        }
        if let Some(to) = partner_now() {
            if to.send_datagram(datagram.payload()).is_ok() {
                relayed.fetch_add(1, Ordering::SeqCst);
            }
        }
    }
    let mut table = seats.lock().unwrap();
    if table.get(&seat).is_some_and(|(held, _)| *held == id) {
        table.remove(&seat);
    }
}
