//! How many datagrams the page still holds, and who waits for it to have let go of them.

use std::collections::HashMap;
use std::task::{Poll, Waker};

/// Datagrams the page may hold at once: what it gets through while the next ones cross the port.
/// More would only wait in the browser, where they can no longer be overtaken or left out.
const MOST_HELD: usize = 8;

#[derive(Default)]
struct Held {
    count: usize,
    waiting: Option<Waker>,
}

/// By peer. Only unreliable channels are counted: a reliable one is paced by its stream.
#[derive(Default)]
pub struct DatagramRoom(HashMap<u32, Held>);

impl DatagramRoom {
    pub fn open(&mut self, peer: u32) {
        self.0.insert(peer, Held::default());
    }

    pub fn sent(&mut self, peer: u32) {
        if let Some(held) = self.0.get_mut(&peer) {
            held.count += 1;
        }
    }

    /// The page let go of one: it is on its way, or the channel refused it.
    pub fn let_go(&mut self, peer: u32) -> Result<(), String> {
        let Some(held) = self.0.get_mut(&peer) else {
            // Said while the peer was being closed here.
            return Ok(());
        };
        if held.count == 0 {
            return Err(format!("peer {peer} let go of a datagram it never had"));
        }
        held.count -= 1;
        if let Some(waker) = held.waiting.take() {
            waker.wake();
        }
        Ok(())
    }

    /// Ready while the page holds few; also once the channel is over, so its end is found out.
    pub fn poll(&mut self, peer: u32, waker: &Waker) -> Poll<()> {
        match self.0.get_mut(&peer) {
            Some(held) if held.count >= MOST_HELD => {
                held.waiting = Some(waker.clone());
                Poll::Pending
            }
            _ => Poll::Ready(()),
        }
    }

    pub fn close(&mut self, peer: u32) {
        if let Some(waker) = self.0.remove(&peer).and_then(|held| held.waiting) {
            waker.wake();
        }
    }

    pub fn close_all(&mut self) {
        for (_, held) in self.0.drain() {
            if let Some(waker) = held.waiting {
                waker.wake();
            }
        }
    }
}
