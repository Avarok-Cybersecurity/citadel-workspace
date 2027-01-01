//! What a member wants of the exit it uses, while its tunnel opens and runs, and what the exit
//! keeps of it.

use citadel_io::tokio::sync::watch;
use citadel_vpn::{Kept, Wish};

/// The member's wish, as whoever holds the other end sets it. Gone, the last one holds.
#[derive(Clone, Debug)]
pub struct Wishes {
    now: watch::Receiver<Wish>,
    /// Where the running tunnel says what the exit keeps.
    told: Option<watch::Sender<Option<Kept>>>,
}

impl From<watch::Receiver<Wish>> for Wishes {
    fn from(now: watch::Receiver<Wish>) -> Self {
        Self { now, told: None }
    }
}

impl Wishes {
    /// One that never changes.
    pub fn always(wish: Wish) -> Self {
        watch::channel(wish).1.into()
    }

    /// The same, `told` what the exit keeps while the tunnel runs.
    pub fn telling(self, told: watch::Sender<Option<Kept>>) -> Self {
        let told = Some(told);
        Self { told, ..self }
    }

    pub(super) fn now(&self) -> Wish {
        *self.now.borrow()
    }

    /// Returns once it was changed.
    pub(super) async fn changed(&mut self) {
        if self.now.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }

    pub(super) fn tell(&self, kept: Option<Kept>) {
        if let Some(told) = &self.told {
            let _new = told.send_if_modified(|last| std::mem::replace(last, kept) != kept);
        }
    }
}
