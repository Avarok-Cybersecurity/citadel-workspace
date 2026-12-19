//! A loopback TCP proxy whose live links the rig can cut, as a dead path does, while it keeps
//! accepting new ones (the heal's).

use citadel_io::tokio;
use citadel_io::tokio::net::{TcpListener, TcpStream};
use citadel_io::tokio::task::JoinSet;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

pub(super) struct Proxy {
    pub(super) addr: SocketAddr,
    links: Arc<Mutex<JoinSet<()>>>,
}

impl Proxy {
    pub(super) async fn start(upstream: SocketAddr) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let links: Arc<Mutex<JoinSet<()>>> = Arc::default();
        let spawned = links.clone();
        drop(tokio::spawn(async move {
            while let Ok((mut client, _)) = listener.accept().await {
                let Ok(mut server) = TcpStream::connect(upstream).await else {
                    continue;
                };
                let _ = spawned.lock().unwrap().spawn(async move {
                    let _ = tokio::io::copy_bidirectional(&mut client, &mut server).await;
                });
            }
        }));
        Self { addr, links }
    }

    /// Closes every live link, both ends.
    pub(super) fn cut(&self) {
        self.links.lock().unwrap().abort_all();
    }
}
