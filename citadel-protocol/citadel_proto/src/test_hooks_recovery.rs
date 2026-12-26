//! Hooks that hold a server at the places a recovery of the account may overtake it: a
//! sign-in whose SYN was opened but not yet kept, and a change to its devices or sign-in factors that arrived but has not
//! reached the account's record.

use super::lock;
use citadel_io::tokio::sync::watch;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

/// Where to hold.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum At {
    SynOpened,
    DeviceChange,
    FactorChange,
}

type Gate = (watch::Sender<bool>, watch::Receiver<bool>);
static HOLDS: OnceLock<Mutex<HashMap<(At, u64), Gate>>> = OnceLock::new();

/// Holds account `cid`'s requests `at` this place until the returned handle is dropped.
pub fn hold(at: At, cid: u64) -> Hold {
    let (arrived_tx, arrived) = watch::channel(false);
    let (release, released) = watch::channel(false);
    let _ = lock(&HOLDS, HashMap::new).insert((at, cid), (arrived_tx, released));
    Hold {
        key: (at, cid),
        arrived,
        release,
    }
}

/// A hold placed by [`hold`]. Dropping it lets the request go on.
pub struct Hold {
    key: (At, u64),
    arrived: watch::Receiver<bool>,
    release: watch::Sender<bool>,
}

impl Hold {
    /// Resolves once a request has reached the place and is being held.
    pub async fn arrived(&mut self) {
        let _ = self.arrived.wait_for(|arrived| *arrived).await;
    }
}

impl Drop for Hold {
    fn drop(&mut self) {
        let _ = lock(&HOLDS, HashMap::new).remove(&self.key);
        let _ = self.release.send(true);
    }
}

pub(crate) async fn reached(at: At, cid: u64) {
    let mut released = {
        let holds = lock(&HOLDS, HashMap::new);
        let Some((arrived, released)) = holds.get(&(at, cid)) else {
            return;
        };
        let _ = arrived.send(true);
        released.clone()
    };
    let _ = released.wait_for(|released| *released).await;
}
