//! Whether a connection is parked (reattach v3, P2P.md §6.1): its peer's C2S session ended
//! involuntarily, so the server holds no relay route for it, and the connection waits up to the
//! node's reattach grace for the peer to resume it by proof. Nothing is sent while it is parked:
//! a frame relayed to a route the server no longer holds is lost, and the peer's ordered channel
//! would wait on it for good. Each park has its own generation, so the expiry of an earlier park
//! never ends a later one.

use citadel_io::tokio::sync::watch;

#[derive(Debug)]
pub(crate) struct ParkSlot {
    /// The generation of the current park, or `None` while the connection runs.
    parked: watch::Sender<Option<u64>>,
}

impl Default for ParkSlot {
    fn default() -> Self {
        Self {
            parked: watch::Sender::new(None),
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
