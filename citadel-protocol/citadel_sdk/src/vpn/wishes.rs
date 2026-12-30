//! What a member wants of the exit it uses, while its tunnel opens and runs.

use citadel_io::tokio::sync::watch;
use citadel_vpn::Wish;

/// The member's wish, as whoever holds the other end sets it. Gone, the last one holds.
#[derive(Clone, Debug)]
pub struct Wishes(watch::Receiver<Wish>);

impl From<watch::Receiver<Wish>> for Wishes {
    fn from(wishes: watch::Receiver<Wish>) -> Self {
        Self(wishes)
    }
}

impl Wishes {
    /// One that never changes.
    pub fn always(wish: Wish) -> Self {
        Self(watch::channel(wish).1)
    }

    pub(super) fn now(&self) -> Wish {
        *self.0.borrow()
    }

    /// Returns once it was changed.
    pub(super) async fn changed(&mut self) {
        if self.0.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}
