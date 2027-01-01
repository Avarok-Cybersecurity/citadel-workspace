//! `citadel.session` (CW-6, `citadel-session-abi.md` §4): an app's C2S session to an external
//! Citadel server, held by the member's agent under an account the agent owns.
//!
//! The account is a V2 identity account, `<id_fp>.app-<install_id[..8]>@<server>`, signed in
//! with the identity's derived password, and lives in the agent's ordinary session map: the
//! agent's own reconnect brings it back under the same CID when its server drops it.
//!
//! A window closing its session lets go of it and no more: the account stays signed in for the
//! member's other windows and for the next open, which so needs no identity, until the member's
//! own session ends or the server no longer allows the install the session (ending.rs).
//!
//! rules.rs decides (pure); this registry holds the sessions; core.rs runs a request against
//! the `SessionTransport` port; the requests (requests/app_session) supply the port.

mod account_turn;
pub(crate) mod core;
mod ending;
pub(crate) mod events;
pub(crate) mod pins;
pub(crate) mod recheck;
pub(crate) mod route;
pub(crate) mod rules;
mod send_order;

use crate::kernel::apps::net::authority::{KernelGrant, SessionLimits};
use citadel_internal_service_types::SessionStatus;
use parking_lot::Mutex;
use rules::{Held, OpenDecision, Refusal};
use std::collections::HashMap;
use tokio::sync::oneshot;

pub use pins::{AppSessionConfig, PinEntry, PinError, PinnedServer};

/// Who a session is for: one per (install, acting user, server) on this member's session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Owner {
    pub member_cid: u64,
    pub install_id: String,
    pub acting_username: String,
}

#[derive(Debug)]
struct Entry {
    owner: Owner,
    app_id: String,
    server: String,
    status: SessionStatus,
    /// 0 until the account has signed in.
    server_cid: u64,
    limits: SessionLimits,
    /// Tells the account's route that the session was ended here (ending.rs).
    end: oneshot::Sender<()>,
    /// Its other end, until the route takes it.
    over: Option<oneshot::Receiver<()>>,
}

/// What an open found or made room for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Reserved {
    Existing {
        session: u32,
        server_cid: u64,
        status: SessionStatus,
    },
    /// A new slot, `Connecting`, for `server` (canonical).
    New { session: u32, server: String },
}

#[derive(Default)]
struct State {
    entries: HashMap<u32, Entry>,
    last: u32,
}

#[derive(Default)]
pub(crate) struct AppSessions {
    state: Mutex<State>,
    /// The checks of what the server still allows (recheck.rs).
    pub(crate) rechecks: recheck::Rechecks,
    /// Whose sign-in or sign-out is under way (account_turn.rs).
    pub(crate) turns: account_turn::AccountTurns,
    /// The order of what each window sends (send_order.rs).
    pub(crate) sends: send_order::SendOrder,
}

impl State {
    fn held(&self, owner: &Owner) -> Vec<Held> {
        let mine = self.entries.iter().filter(|(_, e)| &e.owner == owner);
        mine.map(|(id, e)| Held {
            server: e.server.clone(),
            session: *id,
            status: e.status.clone(),
        })
        .collect()
    }

    fn next_id(&mut self) -> u32 {
        loop {
            self.last = self.last.wrapping_add(1);
            if self.last != 0 && !self.entries.contains_key(&self.last) {
                return self.last;
            }
        }
    }
}

impl AppSessions {
    /// Decide the open under the lock and take the slot, so two opens for one server cannot
    /// both make a session.
    pub(crate) fn reserve(
        &self,
        grant: Option<&KernelGrant>,
        app_id: &str,
        owner: &Owner,
        server: &str,
    ) -> Result<Reserved, Refusal> {
        let mut state = self.state.lock();
        let held = state.held(owner);
        match rules::decide_open(grant, app_id, server, &held)? {
            OpenDecision::Reuse(session) => {
                let entry = &state.entries[&session];
                Ok(Reserved::Existing {
                    session,
                    server_cid: entry.server_cid,
                    status: entry.status.clone(),
                })
            }
            OpenDecision::Open {
                server,
                limits,
                replaces,
            } => {
                if let Some(closed) = replaces {
                    state.entries.remove(&closed);
                }
                let session = state.next_id();
                let (end, over) = oneshot::channel();
                let entry = Entry {
                    owner: owner.clone(),
                    app_id: app_id.to_string(),
                    server: server.clone(),
                    status: SessionStatus::Connecting,
                    server_cid: 0,
                    limits,
                    end,
                    over: Some(over),
                };
                state.entries.insert(session, entry);
                Ok(Reserved::New { session, server })
            }
        }
    }

    /// The session's account signed in. False when the session was ended meanwhile.
    pub(crate) fn connected(&self, session: u32, server_cid: u64) -> bool {
        let mut state = self.state.lock();
        let entry = state.entries.get_mut(&session);
        entry.is_some_and(|entry| {
            entry.server_cid = server_cid;
            entry.status = SessionStatus::Connected;
            true
        })
    }

    /// Takes the session out; its server CID, if it ever signed in.
    pub(crate) fn remove(&self, session: u32) -> Option<u64> {
        let entry = self.state.lock().entries.remove(&session)?;
        Some(entry.server_cid)
    }

    /// The session, if it is this member's and this install's.
    fn owned<T>(
        &self,
        member_cid: u64,
        install_id: &str,
        session: u32,
        read: impl FnOnce(&Entry) -> T,
    ) -> Option<T> {
        let state = self.state.lock();
        let entry = state.entries.get(&session)?;
        let mine = entry.owner.member_cid == member_cid && entry.owner.install_id == install_id;
        mine.then(|| read(entry))
    }

    pub(crate) fn decide_send(
        &self,
        member_cid: u64,
        install_id: &str,
        session: u32,
        body_len: usize,
    ) -> Result<u64, Refusal> {
        let found = self.owned(member_cid, install_id, session, |e| {
            (e.status.clone(), e.server_cid, e.limits)
        });
        let view = found.as_ref().map(|(s, cid, l)| (s, *cid, *l));
        rules::decide_send(view, body_len)
    }

    pub(crate) fn is_owned(&self, member_cid: u64, install_id: &str, session: u32) -> bool {
        self.owned(member_cid, install_id, session, |_| ())
            .is_some()
    }

    /// The session's server CID (0 before it signs in); `None` once it is gone.
    pub(crate) fn server_cid_of(&self, session: u32) -> Option<u64> {
        let state = self.state.lock();
        state.entries.get(&session).map(|e| e.server_cid)
    }

    /// Whether `cid` is an account this registry holds a session for: not the member's own,
    /// so `GetSessions` does not list it.
    pub(crate) fn holds_server_cid(&self, cid: u64) -> bool {
        cid != 0
            && self
                .state
                .lock()
                .entries
                .values()
                .any(|e| e.server_cid == cid)
    }
}

#[cfg(test)]
#[path = "core_tests.rs"]
mod core_tests;
