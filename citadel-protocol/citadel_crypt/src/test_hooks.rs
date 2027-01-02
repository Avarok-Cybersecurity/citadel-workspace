//! Test-only hooks into the crypto (feature `localhost-testing`; absent from any other build): what
//! this process seals to send, before it is sealed, so a test can say what never leaves it.

use std::sync::{Mutex, MutexGuard, PoisonError};

/// `None` until somebody watches.
static SEALED: Mutex<Option<Vec<Vec<u8>>>> = Mutex::new(None);

fn kept() -> MutexGuard<'static, Option<Vec<Vec<u8>>>> {
    SEALED.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Keeps every payload sealed in this process from now on.
pub fn watch_sealed() {
    let _ = kept().get_or_insert_with(Vec::new);
}

/// Every payload sealed since [`watch_sealed`], in order.
pub fn sealed() -> Vec<Vec<u8>> {
    kept().clone().unwrap_or_default()
}

pub(crate) fn seals(payload: &[u8]) {
    if let Some(sealed) = kept().as_mut() {
        sealed.push(payload.to_vec());
    }
}
