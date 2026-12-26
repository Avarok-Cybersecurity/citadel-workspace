//! Deliveries the application has been handed and the store has yet to record.
//!
//! A message handed to the application is shown at once; the store then records it, and only then
//! is the sender told. A stop between the two used to drop the record and the acknowledgement:
//! the sender sent the message again, and an instance that went on from this store's records
//! delivered it a second time. So a stopping instance lets each of these finish first.

use citadel_io::tokio::sync::watch;

pub(crate) struct Recording {
    under_way: watch::Sender<usize>,
}

impl Default for Recording {
    fn default() -> Self {
        Self {
            under_way: watch::channel(0).0,
        }
    }
}

/// Held from the hand-over until the record and the acknowledgement are done, or cut short.
pub(crate) struct Recorded<'a>(&'a Recording);

impl Recording {
    pub(crate) fn begin(&self) -> Recorded<'_> {
        self.under_way.send_modify(|n| *n += 1);
        Recorded(self)
    }

    /// Once nothing handed over is left to record.
    pub(crate) async fn drained(&self) {
        let mut under_way = self.under_way.subscribe();
        let _ = under_way.wait_for(|n| *n == 0).await;
    }
}

impl Drop for Recorded<'_> {
    fn drop(&mut self) {
        self.0.under_way.send_modify(|n| *n -= 1);
    }
}
