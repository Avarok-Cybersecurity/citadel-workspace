//! Which recorded file a `ReceivedFileAction` names. The page's path is only a key: a file is
//! acted on only if the agent itself recorded it for this session, as a RE-VFS pull
//! (`Connection::pulled_reads`) or a received chat file (`Connection::received_reads`, or the
//! account's ledger after a restart, kernel/received_files.rs). Anything else was never
//! received here. The same tables, and the same peer rule, as `ReadPulledFileChunk`
//! (read_pulled.rs).

use super::received_action::Refused;
use crate::kernel::conversations::kv::ConversationKv;
use crate::kernel::pulled_reads::{PulledKey, Recorded};
use crate::kernel::received_reads::{held_elsewhere, resolve, ReceivedTables, Resolved};
use crate::kernel::Connection;
use citadel_internal_service_types::{LeaseHolder, ReceivedFileRefusal};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::Ratchet;
use parking_lot::RwLock;
use std::collections::HashMap;
use web_time::Instant;

/// The sessions' pulled and received tables, as `find` reads them.
pub(crate) trait RecordedFiles: ReceivedTables {
    /// A RE-VFS pull `cid` recorded under `key`, while its peer is still a peer.
    fn pulled(&self, cid: u64, key: &PulledKey) -> Option<Recorded>;
    /// A chat file `cid`'s session holds under `key`.
    fn received(&self, cid: u64, key: &PulledKey) -> Option<Recorded>;
}

impl<R: Ratchet> RecordedFiles for RwLock<HashMap<u64, Connection<R>>> {
    fn pulled(&self, cid: u64, key: &PulledKey) -> Option<Recorded> {
        let lock = self.read();
        let conn = lock.get(&cid)?;
        // A pull's peer must still be a peer, as for a read of it.
        if key
            .peer_cid
            .is_some_and(|peer| !conn.peers.contains_key(&peer))
        {
            return None;
        }
        conn.pulled_reads.recorded(key, Instant::now())
    }

    fn received(&self, cid: u64, key: &PulledKey) -> Option<Recorded> {
        let lock = self.read();
        lock.get(&cid)?.received_reads.recorded(key, Instant::now())
    }
}

/// The file `cid`'s session recorded under `key`, if the transfer it names brought it and this agent, `me`,
/// has it, loading a received one from the account's ledger when the session has not seen it.
pub(crate) async fn find<T: RecordedFiles>(
    tables: &T,
    store: &dyn ConversationKv,
    me: LeaseHolder,
    cid: u64,
    key: &PulledKey,
) -> Result<Recorded, Refused> {
    let found = look_up(tables, store, me, cid, key).await?;
    match found.came_by(key.transfer) {
        true => Ok(found),
        false => Err(Refused::of(ReceivedFileRefusal::Replaced)),
    }
}

async fn look_up<T: RecordedFiles>(
    tables: &T,
    store: &dyn ConversationKv,
    me: LeaseHolder,
    cid: u64,
    key: &PulledKey,
) -> Result<Recorded, Refused> {
    if let Some(recorded) = tables.pulled(cid, &key.of_pull()) {
        return Ok(recorded);
    }
    match resolve(tables, store, me, cid, key).await {
        Ok(Resolved::Here) => tables
            .received(cid, key)
            .ok_or(Refused::of(ReceivedFileRefusal::NotReceived)),
        Ok(Resolved::With(holder)) => Err(Refused {
            refusal: ReceivedFileRefusal::HeldElsewhere,
            message: held_elsewhere(holder),
        }),
        Ok(Resolved::Never) => Err(Refused::of(ReceivedFileRefusal::NotReceived)),
        Err(e) => {
            warn!(target: "citadel", "the received-file ledger of {cid} could not be read: {e}");
            Err(Refused::of(ReceivedFileRefusal::NotReceived))
        }
    }
}

#[cfg(test)]
#[path = "received_lookup_tests.rs"]
mod tests;
