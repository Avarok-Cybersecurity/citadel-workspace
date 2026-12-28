//! A proxy between the agent and its server that delays one resume. Once armed, it holds the
//! first resume the agent sends on a new path, keeps that path's server side open while the
//! agent's side is reset, and on `release` delivers the resume and hands back what the server
//! answered. Every other path is carried as it comes.
//!
//! A path is a stream of frames, each a 4-byte big-endian length and a body. A resume's body
//! starts with [`RESUME_MAGIC`], and so does the server's answer to one.

use std::error::Error;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::tcp::OwnedReadHalf;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch};

/// What a v3 resume, and its answer, start with on the wire.
pub const RESUME_MAGIC: &[u8; 16] = b"citadel-reattac3";

/// No frame of the protocol is longer.
const MAX_FRAME: usize = 16 * 1024 * 1024;

pub struct DelayingProxy {
    pub addr: SocketAddr,
    armed: Arc<AtomicBool>,
    severed: watch::Sender<u64>,
    released: watch::Sender<bool>,
    held: watch::Receiver<bool>,
    answers: mpsc::UnboundedReceiver<Vec<u8>>,
}

#[derive(Clone)]
struct Shared {
    armed: Arc<AtomicBool>,
    severed: watch::Sender<u64>,
    released: watch::Sender<bool>,
    held: watch::Sender<bool>,
    answers: mpsc::UnboundedSender<Vec<u8>>,
}

async fn frame(from: &mut OwnedReadHalf) -> Option<Vec<u8>> {
    let mut prefix = [0u8; 4];
    from.read_exact(&mut prefix).await.ok()?;
    let len = u32::from_be_bytes(prefix) as usize;
    if len > MAX_FRAME {
        return None;
    }
    let mut whole = prefix.to_vec();
    whole.resize(4 + len, 0);
    from.read_exact(&mut whole[4..]).await.ok()?;
    Some(whole)
}

fn is_resume(frame: &[u8]) -> bool {
    frame[4..].starts_with(RESUME_MAGIC)
}

impl DelayingProxy {
    pub async fn start(upstream: SocketAddr) -> Result<Self, Box<dyn Error>> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let (held, was_held) = watch::channel(false);
        let (answered, answers) = mpsc::unbounded_channel();
        let shared = Shared {
            armed: Arc::new(AtomicBool::new(false)),
            severed: watch::channel(0u64).0,
            released: watch::channel(false).0,
            held,
            answers: answered,
        };
        let links = shared.clone();
        tokio::spawn(async move {
            while let Ok((agent, _)) = listener.accept().await {
                let Ok(server) = TcpStream::connect(upstream).await else {
                    continue;
                };
                tokio::spawn(links.clone().carry(agent, server));
            }
        });
        Ok(Self {
            addr,
            armed: shared.armed,
            severed: shared.severed,
            released: shared.released,
            held: was_held,
            answers,
        })
    }

    /// The next resume the agent sends is held.
    pub fn arm(&self) {
        self.armed.store(true, Ordering::SeqCst);
    }

    /// Resets the agent's side of every path. A path whose resume is held keeps its server side.
    pub fn sever(&self) {
        self.severed.send_modify(|generation| *generation += 1);
    }

    /// Waits until a resume is held.
    pub async fn holding(&mut self, within: Duration) -> Result<(), Box<dyn Error>> {
        let held = self.held.wait_for(|held| *held);
        let _ = tokio::time::timeout(within, held).await??;
        Ok(())
    }

    /// Delivers the held resume and returns the body of the server's answer to it.
    pub async fn release(&mut self, within: Duration) -> Result<Vec<u8>, Box<dyn Error>> {
        self.released.send_replace(true);
        let answer = tokio::time::timeout(within, self.answers.recv()).await?;
        answer.ok_or_else(|| "the server closed the path without answering the resume".into())
    }
}

impl Shared {
    async fn carry(self, agent: TcpStream, server: TcpStream) {
        let mut sever = self.severed.subscribe();
        sever.mark_unchanged();
        let (mut from_agent, mut to_agent) = agent.into_split();
        let (mut from_server, mut to_server) = server.into_split();
        let held = loop {
            tokio::select! {
                up = frame(&mut from_agent) => match up {
                    Some(up) if is_resume(&up) && self.armed.swap(false, Ordering::SeqCst) => break up,
                    Some(up) if to_server.write_all(&up).await.is_ok() => {}
                    _ => return,
                },
                down = frame(&mut from_server) => match down {
                    Some(down) if to_agent.write_all(&down).await.is_ok() => {}
                    _ => return,
                },
                _ = sever.changed() => return,
            }
        };
        // The resume waits here. The agent's side goes at the next reset; the server's stays.
        self.held.send_replace(true);
        let mut released = self.released.subscribe();
        tokio::select! {
            _ = sever.changed() => {}
            _ = released.wait_for(|released| *released) => {}
        }
        drop((from_agent, to_agent));
        let _ = released.wait_for(|released| *released).await;
        if to_server.write_all(&held).await.is_err() {
            return;
        }
        while let Some(down) = frame(&mut from_server).await {
            if is_resume(&down) {
                let _ = self.answers.send(down[4..].to_vec());
                return;
            }
        }
    }
}
