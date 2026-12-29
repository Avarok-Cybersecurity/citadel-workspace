//! How each peer stands with the account's exit (docs/plans/vpn/07 §7.10), kept from the workspace
//! server's words as they arrive. [`Standings::standing`] is the one answer, for every kind of
//! exit; [`keep`] has the running exit follow it.

mod confirmed;
mod keep;

pub(crate) use confirmed::OfferedTo;
pub(crate) use keep::{keep, recheck, settle};

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::{ServerSays, Standing};
use confirmed::{At, Confirmed};
use parking_lot::Mutex;
use std::collections::BTreeSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::watch;

use crate::kernel::CitadelWorkspaceService;

/// How often one that waits for the server's word looks whether its wait is over.
const LOOK_AGAIN: Duration = Duration::from_millis(500);

/// A session's: shared by whoever hears the server and whoever serves the peers.
#[derive(Clone, Default)]
pub(crate) struct Standings {
    confirmed: Arc<Mutex<Confirmed>>,
    /// Held from reading how the peers stand until the exit has it: what was read earlier never
    /// overtakes what was read later.
    setting: Arc<tokio::sync::Mutex<()>>,
    /// The exit is offered to everybody in the workspace.
    everybody: Arc<AtomicBool>,
    changed: watch::Sender<()>,
}

impl Standings {
    /// Whom the exit is offered to from now on, and the rooms and offices, which its lanes name to
    /// the workspace server first (`ExitSays::rooms`).
    pub(crate) fn offer_to(&self, offered: OfferedTo, rooms: BTreeSet<String>) {
        let everybody = offered == OfferedTo::Workspace;
        self.everybody.store(everybody, Ordering::Release);
        self.confirmed.lock().offer_to(offered, rooms);
        self.changed.send_replace(());
    }

    /// How `peer` stands with the exit now, for `ExitHost::set`: the server's last word on it and
    /// whom the exit is offered to. `None` while that word may still come.
    pub(crate) fn standing(&self, peer: u64) -> Option<Standing> {
        self.confirmed.lock().standing(peer, At::now())
    }

    /// How `peer`, which asks for a connection or whose connection has arrived, stands: once the
    /// server's word on it has come, or the wait for it is over.
    pub(crate) async fn on_arrival(&self, peer: u64) -> Standing {
        let mut changed = self.changed.subscribe();
        self.confirmed.lock().arrived(peer, At::now());
        loop {
            if let Some(standing) = self.standing(peer) {
                return standing;
            }
            let _ = tokio::time::timeout(LOOK_AGAIN, changed.changed()).await;
        }
    }

    /// `peer`'s connection ended.
    pub(crate) fn left(&self, peer: u64) {
        self.confirmed.lock().left(peer);
    }

    /// The peers that hear the offer now.
    pub(crate) fn told(&self) -> BTreeSet<u64> {
        self.confirmed.lock().told()
    }

    /// Those of the `connected` peers that hear of an exit offered to everybody: all but the ones
    /// the server said no to. Hearing of it is not being served.
    pub(crate) fn told_of(&self, connected: impl IntoIterator<Item = u64>) -> BTreeSet<u64> {
        let everybody = self.everybody.load(Ordering::Acquire);
        let hears = |peer: &u64| everybody && self.standing(*peer) != Some(Standing::NotForYou);
        connected.into_iter().filter(hears).collect()
    }

    /// The server is asked for its words anew: the round to name to it, dated now.
    pub(crate) fn asking(&self) -> u64 {
        self.confirmed.lock().asking(At::now())
    }

    /// The workspace server's answer arrived.
    pub(crate) fn heard(&self, says: &ServerSays) {
        self.confirmed.lock().heard(says, At::now());
        self.changed.send_replace(());
    }
}

/// Asks session `cid`'s workspace server for its words anew: as a link opens, as an exit starts,
/// and every so often while it runs. False with no such session.
pub(crate) fn ask_anew<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> bool {
    match this.server_connection_map.write().get_mut(&cid) {
        Some(conn) => {
            // Dated before it is said: a word is never younger than the question.
            let round = conn.vpn_standings.asking();
            conn.hellos.ask_anew(round);
            true
        }
        None => false,
    }
}
