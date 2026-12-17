//! A hook on a server session that has answered its client's sign-out: its FINAL is on the wire,
//! so the client already reports itself signed out, but the session has not ended and is still in
//! the server's map.

use super::lock;
use citadel_io::tokio::sync::watch;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

static SIGNED_OUT_HOLDS: OnceLock<Mutex<HashMap<u64, watch::Receiver<bool>>>> = OnceLock::new();

/// Holds every server session of `cid` that answers a sign-out, after its answer is sent and
/// before it ends, until the returned handle is dropped.
pub fn hold_signed_out_session(cid: u64) -> SignedOutHold {
    let (release, released) = watch::channel(false);
    let _ = lock(&SIGNED_OUT_HOLDS, HashMap::new).insert(cid, released);
    SignedOutHold { cid, release }
}

/// A hold placed by [`hold_signed_out_session`]. Dropping it lets the session end.
pub struct SignedOutHold {
    cid: u64,
    release: watch::Sender<bool>,
}

impl Drop for SignedOutHold {
    fn drop(&mut self) {
        let _ = lock(&SIGNED_OUT_HOLDS, HashMap::new).remove(&self.cid);
        let _ = self.release.send(true);
    }
}

pub(crate) async fn signed_out_session_held(cid: u64) {
    let held = lock(&SIGNED_OUT_HOLDS, HashMap::new).get(&cid).cloned();
    if let Some(mut released) = held {
        let _ = released.wait_for(|released| *released).await;
    }
}
