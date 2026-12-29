//! A session's lending: the state its windows are shown, and what runs.

use std::sync::{Arc, Weak};

use citadel_internal_service_types::vpn_offer::{VpnOffer, VpnOfferState};
use parking_lot::Mutex;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

pub(super) struct Running {
    pub(super) offer: VpnOffer,
    /// Dropped or sent, the exit ends with this state, `Off` when dropped.
    pub(super) stop: oneshot::Sender<VpnOfferState>,
    pub(super) over: JoinHandle<()>,
}

pub(super) struct Inner {
    pub(super) state: VpnOfferState,
    pub(super) running: Option<Running>,
}

/// A session's lending. The session's own is the last: gone with it, the exit ends.
#[derive(Clone)]
pub(crate) struct Lent {
    pub(super) inner: Arc<Mutex<Inner>>,
    /// Held over each start, change and end: one at a time.
    pub(super) turn: Arc<tokio::sync::Mutex<()>>,
}

impl Default for Lent {
    fn default() -> Self {
        let inner = Inner {
            state: VpnOfferState::Off,
            running: None,
        };
        Self {
            inner: Arc::new(Mutex::new(inner)),
            turn: Arc::default(),
        }
    }
}

impl Lent {
    pub(crate) fn state(&self) -> VpnOfferState {
        self.inner.lock().state
    }

    /// Ends what runs, and returns once every member who used it was told.
    pub(crate) async fn turn_off(&self) {
        let _turn = self.turn.lock().await;
        self.end(VpnOfferState::Off).await;
    }

    /// Whoever asks for the end tells the windows.
    pub(super) async fn end(&self, state: VpnOfferState) {
        let running = {
            let mut inner = self.inner.lock();
            // First: whoever reads it while the exit goes reads what it comes to.
            inner.state = state;
            inner.running.take()
        };
        if let Some(running) = running {
            let _ = running.stop.send(state);
            let _over = running.over.await;
        }
    }
}

/// Notes an end that nobody asked for; one that was asked for is noted by whoever did. Whether it is
/// the first.
pub(super) fn by_itself(lent: &Weak<Mutex<Inner>>, state: VpnOfferState) -> bool {
    let Some(lent) = lent.upgrade() else {
        return false;
    };
    let mut inner = lent.lock();
    if inner.running.take().is_none() {
        return false;
    }
    inner.state = state;
    true
}
