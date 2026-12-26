//! A window's LocalDB request for the shared store, the bucket of account 0.
//!
//! Each key in that bucket is used by its scope
//! (key_scope.rs): a record of one account by a connection attached to that account's session,
//! a shared record by any. A list shows a window the keys it may read; a clear removes the keys
//! it may write. The agent's own reads and writes (requests/agent_own.rs) do not come this way.

use super::key_scope::{accounts_named_in, key_scope, shape_of, window_may, Answer, Use};
use super::{
    clear_all_kv, delete_kv, get_all_kv, get_kv, hide_reserved_keys, saved_accounts, set_kv,
};
use crate::kernel::requests::{refusal_response, HandledRequestResult, REFUSED};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::Ratchet;
use std::collections::HashSet;
use uuid::Uuid;

/// The account number of the shared bucket.
pub(crate) const SHARED_STORE: u64 = 0;

/// Whether `command` is a LocalDB request for the shared store.
pub(crate) fn concerns(command: &InternalServiceRequest) -> bool {
    matches!(
        command,
        InternalServiceRequest::LocalDBGetKV {
            cid: SHARED_STORE,
            ..
        } | InternalServiceRequest::LocalDBSetKV {
            cid: SHARED_STORE,
            ..
        } | InternalServiceRequest::LocalDBDeleteKV {
            cid: SHARED_STORE,
            ..
        } | InternalServiceRequest::LocalDBGetAllKV {
            cid: SHARED_STORE,
            ..
        } | InternalServiceRequest::LocalDBClearAllKV {
            cid: SHARED_STORE,
            ..
        }
    )
}

/// What one connection may use of the shared store, as of one request.
pub(crate) struct Window {
    /// The accounts whose sessions the connection is attached to.
    attached: HashSet<u64>,
    /// The accounts this agent holds.
    local: HashSet<u64>,
}

impl Window {
    pub(crate) fn new(attached: HashSet<u64>, local: HashSet<u64>) -> Self {
        Self { attached, local }
    }

    async fn of<T: IOInterface, R: Ratchet>(
        this: &CitadelWorkspaceService<T, R>,
        connection: Uuid,
    ) -> Result<Self, String> {
        let held = this
            .remote()
            .account_manager()
            .get_persistence_handler()
            .get_clients_metadata(None)
            .await
            .map_err(|e| e.into_string())?;
        let mut local: HashSet<u64> = held
            .into_iter()
            .filter(|account| account.is_personal)
            .map(|account| account.cid)
            .collect();
        let sessions = this.server_connection_map.read();
        local.extend(sessions.keys().copied());
        let attached = sessions
            .iter()
            .filter(|(_, session)| session.subscribers.contains(connection))
            .map(|(cid, _)| *cid)
            .collect();
        Ok(Self::new(attached, local))
    }

    fn may(&self, key: &str, this_use: Use) -> Answer {
        let scope = key_scope(key, &self.local);
        window_may(scope, this_use, |account| self.attached.contains(&account))
    }

    /// Say in the log that a use of `key` was refused: its shape and scope, never the key.
    fn log_refused(&self, key: &str, this_use: Use) {
        log::warn!(target: "citadel",
            "Shared store: {this_use:?} of a key shaped {} is refused, the key being {}",
            shape_of(key), key_scope(key, &self.local).kind());
    }

    /// Whether the window may read `key`, which holds `value`.
    pub(crate) fn reads(&self, key: &str, value: &[u8]) -> bool {
        match self.may(key, Use::Read) {
            Answer::Allowed => true,
            Answer::Refused => false,
            Answer::IfNamedInValue => accounts_named_in(value)
                .iter()
                .any(|account| self.attached.contains(account)),
        }
    }

    /// Whether the window may write or remove `key`.
    pub(crate) fn writes(&self, key: &str) -> bool {
        self.may(key, Use::Write) == Answer::Allowed
    }
}

/// Answer `command`, a LocalDB request for the shared store (`concerns`), for the window on
/// `connection`.
pub(crate) async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    connection: Uuid,
    command: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let window = match Window::of(this, connection).await {
        Ok(window) => window,
        Err(e) => {
            log::error!(target: "citadel", "Shared store: the accounts held here could not be read, so the request is refused: {e}");
            return refusal_response(&command, connection, REFUSED);
        }
    };
    let command = saved_accounts::as_stored(command);
    let refuse = |key: &str, this_use: Use| {
        window.log_refused(key, this_use);
        refusal_response(&command, connection, REFUSED)
    };
    match &command {
        InternalServiceRequest::LocalDBGetKV { key, .. } => {
            if window.may(key, Use::Read) == Answer::Refused {
                return refuse(key, Use::Read);
            }
            let handled = get_kv::handle(this, connection, command.clone()).await?;
            match &handled.response {
                InternalServiceResponse::LocalDBGetKVSuccess(found)
                    if !window.reads(&found.key, &found.value) =>
                {
                    refuse(key, Use::Read)
                }
                _ => Some(served(handled)),
            }
        }
        InternalServiceRequest::LocalDBSetKV { key, .. }
        | InternalServiceRequest::LocalDBDeleteKV { key, .. }
            if !window.writes(key) =>
        {
            refuse(key, Use::Write)
        }
        InternalServiceRequest::LocalDBSetKV { .. } => {
            set_kv::handle(this, connection, command).await
        }
        InternalServiceRequest::LocalDBDeleteKV { .. } => {
            delete_kv::handle(this, connection, command).await
        }
        InternalServiceRequest::LocalDBGetAllKV { .. } => {
            get_all_kv::handle(this, connection, command)
                .await
                .map(hide_reserved_keys)
                .map(|listed| shown_to(&window, listed))
                .map(served)
        }
        InternalServiceRequest::LocalDBClearAllKV { .. } => {
            let may_clear = |key: &str| window.writes(key) && !this.hosts_conversation_at(key);
            clear_all_kv::handle(this, connection, command, &may_clear).await
        }
        _ => unreachable!("only a LocalDB request for the shared store is routed here"),
    }
}

/// An answer as a window is given it (`saved_accounts::as_served`).
fn served(mut handled: HandledRequestResult) -> HandledRequestResult {
    handled.response = saved_accounts::as_served(handled.response);
    handled
}

/// A list of the shared store, with the keys `window` may read.
pub(crate) fn shown_to(window: &Window, mut listed: HandledRequestResult) -> HandledRequestResult {
    if let InternalServiceResponse::LocalDBGetAllKVSuccess(success) = &mut listed.response {
        success.map.retain(|key, value| window.reads(key, value));
    }
    listed
}

#[cfg(test)]
#[path = "shared_store_tests.rs"]
mod tests;
