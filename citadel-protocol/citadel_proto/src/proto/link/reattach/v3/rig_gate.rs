//! A loopback TCP proxy for a migrate's new path whose directions the test can hold at a chosen
//! frame, so a race between a migrate and a rekey is run in one order every time, not by timing.
//! A held frame, and everything behind it, waits until the gate opens; nothing is lost. A gate can
//! also tamper with one frame, as a path that rewrites what it carries.

use citadel_io::tokio;
use citadel_io::tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use citadel_io::tokio::net::{TcpListener, TcpStream};
use citadel_io::tokio::sync::watch;
use citadel_io::tokio::task::JoinSet;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

/// Which frame a direction is held at.
#[derive(Copy, Clone)]
pub(super) enum HoldAt {
    /// Never.
    Nothing,
    /// The frame of this index, from 0.
    Index(usize),
    /// The first frame whose body starts with these bytes.
    Prefix(&'static [u8]),
    /// One frame only: the first whose body starts with these bytes. Later ones pass.
    Once(&'static [u8]),
}

#[derive(Clone)]
pub(super) struct Gate {
    at: Arc<Mutex<HoldAt>>,
    held: watch::Sender<bool>,
    open: watch::Sender<bool>,
    tamper: Arc<Mutex<Option<&'static [u8]>>>,
    tampered: watch::Sender<bool>,
}

impl Gate {
    fn new(at: HoldAt) -> Self {
        Self {
            at: Arc::new(Mutex::new(at)),
            held: watch::channel(false).0,
            open: watch::channel(false).0,
            tamper: Arc::default(),
            tampered: watch::channel(false).0,
        }
    }

    /// Flips the last byte of the first frame whose body starts with `prefix`.
    pub(super) fn tamper_with(&self, prefix: &'static [u8]) {
        *self.tamper.lock().unwrap() = Some(prefix);
    }

    /// Waits until a frame was tampered with.
    pub(super) async fn tampered(&self) {
        let mut tampered = self.tampered.subscribe();
        let _ = tampered.wait_for(|tampered| *tampered).await;
    }

    fn tampers(&self, frame: &mut [u8]) {
        let mut tamper = self.tamper.lock().unwrap();
        if tamper.is_some_and(|prefix| frame[4..].starts_with(prefix)) {
            *tamper = None;
            if let Some(last) = frame.last_mut() {
                *last ^= 0x01;
            }
            self.tampered.send_replace(true);
        }
    }

    /// Holds the next frame whose body starts with `prefix`, and only that one, whatever was held here before.
    pub(super) fn hold_once(&self, prefix: &'static [u8]) {
        self.held.send_replace(false);
        self.open.send_replace(false);
        *self.at.lock().unwrap() = HoldAt::Once(prefix);
    }

    /// Waits until a frame is held here.
    pub(super) async fn holding(&self) {
        let mut held = self.held.subscribe();
        let _ = held.wait_for(|held| *held).await;
    }

    /// Lets the held frame, and all behind it, through.
    pub(super) fn open(&self) {
        self.open.send_replace(true);
    }

    fn holds(&self, index: usize, body: &[u8]) -> bool {
        let mut at = self.at.lock().unwrap();
        match *at {
            HoldAt::Nothing => false,
            HoldAt::Index(at) => index == at,
            HoldAt::Prefix(prefix) => body.starts_with(prefix),
            HoldAt::Once(prefix) => {
                let first = body.starts_with(prefix);
                if first {
                    *at = HoldAt::Nothing;
                }
                first
            }
        }
    }

    async fn pump(&self, mut from: impl AsyncRead + Unpin, mut to: impl AsyncWrite + Unpin) {
        for index in 0.. {
            let mut prefix = [0u8; 4];
            if from.read_exact(&mut prefix).await.is_err() {
                return;
            }
            let mut frame = prefix.to_vec();
            frame.resize(4 + u32::from_be_bytes(prefix) as usize, 0);
            if from.read_exact(&mut frame[4..]).await.is_err() {
                return;
            }
            self.tampers(&mut frame);
            if !*self.open.borrow() && self.holds(index, &frame[4..]) {
                self.held.send_replace(true);
                let _ = self.open.subscribe().wait_for(|open| *open).await;
            }
            if to.write_all(&frame).await.is_err() {
                return;
            }
        }
    }
}

pub(super) struct GateProxy {
    pub(super) addr: SocketAddr,
    /// Client to server.
    pub(super) up: Gate,
    /// Server to client.
    pub(super) down: Gate,
    links: Arc<Mutex<JoinSet<()>>>,
}

impl GateProxy {
    pub(super) async fn start(upstream: SocketAddr, up: HoldAt, down: HoldAt) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (up, down) = (Gate::new(up), Gate::new(down));
        let links: Arc<Mutex<JoinSet<()>>> = Arc::default();
        let (spawned, gates) = (links.clone(), (up.clone(), down.clone()));
        drop(tokio::spawn(async move {
            while let Ok((client, _)) = listener.accept().await {
                let Ok(server) = TcpStream::connect(upstream).await else {
                    continue;
                };
                let (up, down) = gates.clone();
                let _ = spawned.lock().unwrap().spawn(async move {
                    let (client_rx, client_tx) = client.into_split();
                    let (server_rx, server_tx) = server.into_split();
                    tokio::select! {
                        () = up.pump(client_rx, server_tx) => {}
                        () = down.pump(server_rx, client_tx) => {}
                    }
                });
            }
        }));
        Self {
            addr,
            up,
            down,
            links,
        }
    }

    /// Closes every live link, both ends.
    pub(super) fn cut(&self) {
        self.links.lock().unwrap().abort_all();
    }
}
