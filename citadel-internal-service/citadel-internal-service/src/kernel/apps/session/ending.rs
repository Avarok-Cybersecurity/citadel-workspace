//! What ends an app session besides its own account's link: the member's session being over, and
//! the server no longer allowing the install what the session stands on. Either way the entry
//! goes first and the account's route is then told, which signs the account out (route.rs).

use super::rules;
use super::AppSessions;
use crate::kernel::apps::net::authority::KernelGrant;
use citadel_internal_service_types::{app_session_reason, AppSessionState, SessionStatus};
use std::collections::BTreeSet;
use tokio::sync::oneshot;

impl AppSessions {
    /// Resolves once `session` is ended here; `None` when it already was.
    pub(crate) fn when_over(&self, session: u32) -> Option<oneshot::Receiver<()>> {
        self.state.lock().entries.get_mut(&session)?.over.take()
    }

    /// The member's own session is over: every app session held for it ends.
    pub(crate) fn member_ended(&self, member_cid: u64) {
        let mut state = self.state.lock();
        let mine = state
            .entries
            .extract_if(|_, e| e.owner.member_cid == member_cid);
        for (_, entry) in mine {
            // No route yet: the open in progress finds its slot gone and signs out itself.
            let _no_route = entry.end.send(());
        }
    }

    /// The installs `member_cid` holds sessions for.
    pub(crate) fn installs_of(&self, member_cid: u64) -> BTreeSet<String> {
        let state = self.state.lock();
        let mine = state
            .entries
            .values()
            .filter(|e| e.owner.member_cid == member_cid);
        mine.map(|e| e.owner.install_id.clone()).collect()
    }

    /// Holds the member's sessions of `install_id` to what the server now says of it: one it
    /// still allows takes over the limits, and any other ends. What the windows are told.
    pub(crate) fn apply_grant(
        &self,
        member_cid: u64,
        install_id: &str,
        grant: Option<&KernelGrant>,
    ) -> Vec<AppSessionState> {
        let mut state = self.state.lock();
        let withdrawn = state.entries.extract_if(|_, e| {
            if e.owner.member_cid != member_cid || e.owner.install_id != install_id {
                return false;
            }
            match rules::granted(grant, &e.app_id, &e.server) {
                Ok((_, limits)) => {
                    e.limits = limits;
                    false
                }
                Err(_) => true,
            }
        });
        let mut told = Vec::new();
        for (session, entry) in withdrawn {
            if !matches!(entry.status, SessionStatus::Closed { .. }) {
                told.push(AppSessionState {
                    cid: member_cid,
                    request_id: None,
                    install_id: entry.owner.install_id,
                    session,
                    server_cid: entry.server_cid,
                    state: SessionStatus::Closed {
                        reason: app_session_reason::UNGRANTED.to_string(),
                    },
                });
            }
            // No route yet: the open in progress finds its slot gone and signs out itself.
            let _no_route = entry.end.send(());
        }
        told
    }
}
