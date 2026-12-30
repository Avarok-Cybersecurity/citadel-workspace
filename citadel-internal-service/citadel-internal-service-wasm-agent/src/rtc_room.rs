//! How many datagrams the page still holds, and who waits for it to have let go of them.

use std::collections::HashMap;
use std::task::{Poll, Waker};
use std::time::Duration;

/// Datagrams the page may hold at once: what it gets through while the next ones cross the port.
/// More would only wait in the browser, where they can no longer be overtaken or left out.
const MOST_HELD: usize = 8;
/// The same for paced datagrams, which do not wait behind the others: two thirds of a second of
/// sound, so a page whose line carries nothing collects no more.
const MOST_HELD_PACED: usize = 32;

#[derive(Default)]
struct Held {
    count: usize,
    waiting: Option<Waker>,
    round_trip: Option<Duration>,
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

    /// The page measured `peer`'s round trip.
    pub fn took(&mut self, peer: u32, millis: u32) {
        if let Some(held) = self.0.get_mut(&peer) {
            held.round_trip = Some(Duration::from_millis(millis.into()));
        }
    }

    pub fn round_trip(&self, peer: u32) -> Option<Duration> {
        self.0.get(&peer).and_then(|held| held.round_trip)
    }

    /// Ready while the page holds few; also once the channel is over, so its end is found out.
    pub fn poll(&mut self, peer: u32, waker: &Waker) -> Poll<()> {
        self.poll_below(MOST_HELD, peer, waker)
    }

    /// [`Self::poll`], for a paced datagram.
    pub fn poll_paced(&mut self, peer: u32, waker: &Waker) -> Poll<()> {
        self.poll_below(MOST_HELD_PACED, peer, waker)
    }

    fn poll_below(&mut self, most: usize, peer: u32, waker: &Waker) -> Poll<()> {
        match self.0.get_mut(&peer) {
            Some(held) if held.count >= most => {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_paced_datagram_goes_while_the_others_wait_until_far_too_many_do() {
        let waker = Waker::noop();
        let mut room = DatagramRoom::default();
        room.open(1);
        while room.poll(1, waker).is_ready() {
            room.sent(1);
        }
        let mut paced = 0;
        while room.poll_paced(1, waker).is_ready() {
            room.sent(1);
            paced += 1;
            assert!(paced < 100, "the page is given no end of datagrams");
        }
        assert_eq!(paced, MOST_HELD_PACED - MOST_HELD);
        room.let_go(1).unwrap();
        assert!(room.poll_paced(1, waker).is_ready());
        assert!(room.poll(1, waker).is_pending());
    }

    #[test]
    fn a_round_trip_is_the_last_one_the_page_measured_for_that_peer() {
        let mut room = DatagramRoom::default();
        room.open(1);
        room.open(2);
        assert_eq!(room.round_trip(1), None);
        room.took(1, 42);
        room.took(1, 40);
        assert_eq!(room.round_trip(1), Some(Duration::from_millis(40)));
        assert_eq!(room.round_trip(2), None);
    }
}
