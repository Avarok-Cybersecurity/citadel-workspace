//! A TCP proxy whose live links the test can end, as a tower handover or a dead Wi-Fi does, while
//! it keeps accepting new ones. [`KillableProxy::cut`] closes both ends; [`KillableProxy::vanish`]
//! drops the client's end and keeps the server's open, so the server sees nothing end.
//! [`KillableProxy::reset`] resets both ends, as a host that lost the connection does.
//! [`KillableProxy::refuse`] makes it close every new link at once, as a server out of reach does.
//! [`KillableProxy::tamper`] rewrites a reattach, or its answer, in flight.

#[path = "link_delay.rs"]
pub mod link_delay;

use citadel_io::tokio;
use citadel_io::tokio::io::AsyncWriteExt;
use citadel_io::tokio::net::tcp::{OwnedReadHalf, OwnedWriteHalf};
use citadel_io::tokio::net::{TcpListener, TcpStream};
use citadel_io::tokio::sync::{oneshot, watch};
use citadel_io::tokio::task::JoinSet;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

pub use super::link_tamper::{Edit, Tamper};
use super::link_withhold::pump;
pub use super::link_withhold::Withhold;

/// How a live link is ended without closing both ends in order.
enum End {
    Vanish,
    Reset,
}

/// The proxy's handle: how many links it accepted, and the switches that end the live ones.
#[derive(Clone)]
pub struct KillableProxy {
    pub addr: SocketAddr,
    links: Arc<Mutex<JoinSet<()>>>,
    ends: Arc<Mutex<Vec<oneshot::Sender<End>>>>,
    accepted: watch::Receiver<usize>,
    refusing: Arc<AtomicBool>,
    /// A client frame to lose on its way to the server ([`Withhold::arm`]).
    pub withhold: Withhold,
    /// A server frame to lose on its way to the client. Like [`Self::withhold`], it applies to a
    /// link accepted while armed.
    pub withhold_down: Withhold,
    /// A reattach, or its answer, to rewrite on its way ([`Tamper::arm`]).
    pub tamper: Tamper,
}

impl KillableProxy {
    /// Forwards every connection to `upstream` both ways until it is ended.
    pub async fn start(upstream: SocketAddr) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let links = Arc::new(Mutex::new(JoinSet::new()));
        let ends: Arc<Mutex<Vec<oneshot::Sender<End>>>> = Arc::default();
        let (count, accepted) = watch::channel(0usize);
        let refusing: Arc<AtomicBool> = Arc::default();
        let (withhold, withhold_down) = (Withhold::default(), Withhold::default());
        let tamper = Tamper::default();
        let (spawned, armed, refused) = (links.clone(), ends.clone(), refusing.clone());
        let held = Held {
            up: withhold.clone(),
            down: withhold_down.clone(),
            tamper: tamper.clone(),
        };
        drop(tokio::spawn(async move {
            while let Ok((client, _)) = listener.accept().await {
                if refused.load(Ordering::SeqCst) {
                    drop(client);
                    continue;
                }
                let server = TcpStream::connect(upstream).await.unwrap();
                let (end, ended) = oneshot::channel();
                armed.lock().unwrap().push(end);
                count.send_modify(|n| *n += 1);
                let link = forward(client, server, ended, held.clone());
                let _ = spawned.lock().unwrap().spawn(link);
            }
        }));
        Self {
            addr,
            links,
            ends,
            accepted,
            refusing,
            withhold,
            withhold_down,
            tamper,
        }
    }

    /// While `refuse` holds, every new link is closed as soon as it is accepted, and not counted.
    pub fn refuse(&self, refuse: bool) {
        self.refusing.store(refuse, Ordering::SeqCst);
    }

    /// Closes every live link at once, both ends.
    pub fn cut(&self) {
        self.links.lock().unwrap().abort_all();
    }

    /// Drops the client's end of every live link and leaves the server's open.
    pub fn vanish(&self) {
        self.end_all(|| End::Vanish);
    }

    /// Resets both ends of every live link. One accepted while armed is only cut.
    pub fn reset(&self) {
        self.end_all(|| End::Reset);
    }

    fn end_all(&self, end: impl Fn() -> End) {
        for link in self.ends.lock().unwrap().drain(..) {
            let _ = link.send(end());
        }
    }

    /// How many links the proxy has accepted so far.
    pub fn count(&self) -> usize {
        *self.accepted.borrow()
    }

    /// Waits until the proxy has accepted `n` links in all.
    pub async fn accepted(&self, n: usize) {
        let mut accepted = self.accepted.clone();
        accepted.wait_for(|count| *count >= n).await.unwrap();
    }
}

/// What a link is armed with when it is accepted.
#[derive(Clone)]
struct Held {
    up: Withhold,
    down: Withhold,
    tamper: Tamper,
}

impl Held {
    fn is_armed(&self) -> bool {
        self.up.is_armed() || self.down.is_armed() || self.tamper.is_armed()
    }
}

/// One way of a link, whose end is passed on as an end and leaves the other way open, as TCP does:
/// closing both ways at the first end resets a client that is still sending, and a reset end may
/// discard an answer it had received and not read.
async fn one_way(from: &mut OwnedReadHalf, to: &mut OwnedWriteHalf, withhold: Withhold) {
    pump(from, &mut *to, withhold).await;
    // Refused when that end is gone, which the other way then ends by.
    let _ = to.shutdown().await;
}

/// Forwards one link both ways until it ends or is ended. A link accepted while armed reads its
/// frames one at a time where a withhold is armed, and lets the tamper see its first frames; any
/// other link is copied untouched.
async fn forward(
    mut client: TcpStream,
    mut server: TcpStream,
    ended: oneshot::Receiver<End>,
    held: Held,
) {
    if !held.is_armed() {
        tokio::select! {
            _ = tokio::io::copy_bidirectional(&mut client, &mut server) => {}
            Ok(end) = ended => match end {
                End::Vanish => std::mem::forget(server),
                End::Reset => {
                    client.set_zero_linger().unwrap();
                    server.set_zero_linger().unwrap();
                }
            },
        }
        return;
    }
    let (mut client_rx, mut client_tx) = client.into_split();
    let (mut server_rx, mut server_tx) = server.into_split();
    if held.tamper.is_armed() {
        let first = held.tamper.first_frames(
            &mut client_rx,
            &mut server_tx,
            &mut server_rx,
            &mut client_tx,
        );
        if first.await.is_err() {
            return;
        }
    }
    let (up, down) = (
        one_way(&mut client_rx, &mut server_tx, held.up),
        one_way(&mut server_rx, &mut client_tx, held.down),
    );
    tokio::select! {
        _ = async { tokio::join!(up, down) } => {}
        Ok(end) = ended => if let End::Vanish = end {
            std::mem::forget((server_rx, server_tx));
        },
    }
}
