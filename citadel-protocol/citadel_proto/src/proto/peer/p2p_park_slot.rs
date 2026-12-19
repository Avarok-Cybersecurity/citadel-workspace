//! Whether a connection is parked (reattach v3, P2P.md §6.1): its peer's C2S session ended
//! involuntarily, so the server holds no relay route for it, and the connection waits up to the
//! node's reattach grace for the peer to resume it by proof. Nothing is sent while it is parked:
//! a frame relayed to a route the server no longer holds is lost, and the peer's ordered channel
//! would wait on it for good. Each park has its own generation, so the expiry of an earlier park
//! never ends a later one.

use citadel_io::tokio::sync::{oneshot, watch};
use citadel_io::Mutex;

pub(crate) struct ParkSlot {
    /// The generation of the current park, or `None` while the connection runs.
    parked: watch::Sender<Option<u64>>,
    // Native only: a browser neither resumes nor admits a parked link.
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    /// The resuming end: where the peer's answer to its resume goes (`link::p2p::resume_relayed`).
    answer: Mutex<Option<oneshot::Sender<Vec<u8>>>>,
    // Native only: a browser neither resumes nor admits a parked link.
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    /// The issuing end: the ratchet version of the resume it answered, whose confirmation commits,
    /// and how many of this end's messages the resumer said it holds.
    answered_at: Mutex<Option<(u32, u64)>>,
}

// By hand: the browser's `Mutex` has no `Debug`.
impl std::fmt::Debug for ParkSlot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ParkSlot")
            .field("parked", &self.parked())
            .finish()
    }
}

impl Default for ParkSlot {
    fn default() -> Self {
        Self {
            parked: watch::Sender::new(None),
            answer: Mutex::new(None),
            answered_at: Mutex::new(None),
        }
    }
}

impl ParkSlot {
    /// Parks the connection, returning the new park's generation.
    pub(crate) fn park(&self) -> u64 {
        let mut generation = 0;
        self.parked.send_modify(|parked| {
            generation = parked.map_or(1, |g| g + 1);
            *parked = Some(generation);
        });
        generation
    }

    /// Ends the park, whichever it is: the connection runs again. `true` when it was parked.
    pub(crate) fn unpark(&self) -> bool {
        self.parked.send_replace(None).is_some()
    }

    /// The current park's generation.
    pub(crate) fn parked(&self) -> Option<u64> {
        *self.parked.borrow()
    }

    /// The resuming end waits for the peer's answer here; a later wait replaces an earlier one.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn await_answer(&self) -> oneshot::Receiver<Vec<u8>> {
        let (tx, rx) = oneshot::channel();
        *self.answer.lock() = Some(tx);
        rx
    }

    /// The peer's answer arrived: `false` when no resume of this end waits for one.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn deliver_answer(&self, answer: Vec<u8>) -> bool {
        self.answer
            .lock()
            .take()
            .is_some_and(|waiting| waiting.send(answer).is_ok())
    }

    /// The issuing end answered a resume sealed at `version`, whose resumer holds `received` of
    /// this end's messages.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn answered(&self, version: u32, received: u64) {
        *self.answered_at.lock() = Some((version, received));
    }

    /// The resume this end answered, taken once by its confirmation.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn take_answered(&self) -> Option<(u32, u64)> {
        self.answered_at.lock().take()
    }

    /// Resolves once the connection is not parked.
    pub(crate) async fn running(&self) {
        let mut parked = self.parked.subscribe();
        // The sender lives as long as this slot, which the caller holds.
        let _ = parked.wait_for(Option::is_none).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_io::tokio;
    use std::time::Duration;

    #[test]
    fn each_park_has_its_own_generation() {
        let slot = ParkSlot::default();
        assert_eq!(slot.parked(), None);
        assert!(!slot.unpark());
        assert_eq!(slot.park(), 1);
        assert_eq!(slot.park(), 2);
        assert_eq!(slot.parked(), Some(2));
        assert!(slot.unpark());
        assert_eq!(slot.parked(), None);
    }

    /// Control: resolve `running` without waiting, and the first wait ends while parked.
    #[tokio::test]
    async fn a_parked_connection_runs_only_once_unparked() {
        let slot = std::sync::Arc::new(ParkSlot::default());
        slot.running().await;
        let _ = slot.park();
        let waiting = tokio::time::timeout(Duration::from_millis(50), slot.running()).await;
        assert!(waiting.is_err(), "ran while parked");
        let woken = {
            let slot = slot.clone();
            tokio::spawn(async move { slot.running().await })
        };
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert!(slot.unpark());
        tokio::time::timeout(Duration::from_secs(1), woken)
            .await
            .expect("never ran once unparked")
            .unwrap();
    }
}
