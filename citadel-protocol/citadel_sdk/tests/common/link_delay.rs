//! A TCP proxy that delays every byte by a fixed time each way, as a long path does, and records
//! how each of its links ended on each side: a FIN (an orderly close) or a reset. A migrate's old
//! path must end with FINs (TESTS.md E7): a reset can discard bytes the other end had not read.
//! The proxy can also be cut, losing whatever it still holds, as a path that dies (E2).

use citadel_io::tokio;
use citadel_io::tokio::io::{AsyncReadExt, AsyncWriteExt};
use citadel_io::tokio::net::tcp::{OwnedReadHalf, OwnedWriteHalf};
use citadel_io::tokio::net::{TcpListener, TcpStream};
use citadel_io::tokio::sync::{mpsc, watch};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::time::Instant;

/// How one side of a link ended, as the proxy read it.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum End {
    Fin,
    Reset,
}

/// Each side's end of one link: what the client sent, then what the server sent.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Ends {
    pub client: End,
    pub server: End,
}

#[derive(Clone)]
pub struct DelayProxy {
    pub addr: SocketAddr,
    accepted: watch::Receiver<usize>,
    ended: watch::Receiver<Vec<Ends>>,
    cut: Arc<watch::Sender<bool>>,
}

impl DelayProxy {
    /// Forwards every link to `upstream`, each byte `delay` late in either direction.
    pub async fn start(upstream: SocketAddr, delay: Duration) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (count, accepted) = watch::channel(0usize);
        let (record, ended) = watch::channel(Vec::new());
        let cut = Arc::new(watch::channel(false).0);
        let cuts = cut.clone();
        drop(tokio::spawn(async move {
            while let Ok((client, _)) = listener.accept().await {
                let server = TcpStream::connect(upstream).await.unwrap();
                count.send_modify(|n| *n += 1);
                let record = record.clone();
                let mut cut = cuts.subscribe();
                drop(tokio::spawn(async move {
                    let (client_rx, client_tx) = client.into_split();
                    let (server_rx, server_tx) = server.into_split();
                    let relayed = async {
                        tokio::join!(
                            relay(client_rx, server_tx, delay),
                            relay(server_rx, client_tx, delay)
                        )
                    };
                    tokio::select! {
                        ((client_sent, server_took), (server_sent, client_took)) = relayed => {
                            let client = client_sent.or_reset(client_took);
                            let server = server_sent.or_reset(server_took);
                            record.send_modify(|ends| ends.push(Ends { client, server }));
                        }
                        _ = cut.wait_for(|cut| *cut) => {}
                    }
                }));
            }
        }));
        Self {
            addr,
            accepted,
            ended,
            cut,
        }
    }

    /// Closes every link, now and from now on, losing all the proxy still holds.
    pub fn cut(&self) {
        self.cut.send_replace(true);
    }

    pub fn count(&self) -> usize {
        *self.accepted.borrow()
    }

    /// Waits until `n` links ended, both ways, and returns how every ended link did.
    pub async fn ended(&self, n: usize) -> Vec<Ends> {
        let mut ended = self.ended.clone();
        let ends = ended
            .wait_for(|ends| ends.len() >= n)
            .await
            .unwrap()
            .clone();
        ends
    }
}

impl End {
    /// A side that took its bytes back with a reset was reset, however its sending half ended.
    fn or_reset(self, took: End) -> End {
        if took == End::Reset {
            End::Reset
        } else {
            self
        }
    }
}

/// Copies `from` to `to`, each chunk `delay` after it was read; a FIN is passed on once
/// everything before it was. Returns how `from` ended, and whether `to` refused a write with a
/// reset (bytes reaching a socket closed with data unread are answered with one).
async fn relay(mut from: OwnedReadHalf, mut to: OwnedWriteHalf, delay: Duration) -> (End, End) {
    let (queue, mut due) = mpsc::unbounded_channel::<(Instant, Vec<u8>)>();
    let write = async move {
        while let Some((at, bytes)) = due.recv().await {
            tokio::time::sleep_until(at).await;
            if to.write_all(&bytes).await.is_err() {
                return End::Reset;
            }
        }
        match to.shutdown().await {
            Ok(()) => End::Fin,
            Err(_) => End::Reset,
        }
    };
    let read = async move {
        let mut chunk = vec![0u8; 64 * 1024];
        loop {
            match from.read(&mut chunk).await {
                Ok(0) => return End::Fin,
                Ok(n) => {
                    let _ = queue.send((Instant::now() + delay, chunk[..n].to_vec()));
                }
                Err(_) => return End::Reset,
            }
        }
    };
    tokio::join!(read, write)
}
