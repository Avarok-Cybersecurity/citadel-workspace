//! A session another agent of this device signed in to while this one hung (a stopped process, a
//! machine too busy to run it): the page left it after a while, and the browser's agent went on
//! with the account from its copy (docs/AGENT-HANDOVER.md, "An agent that hangs and wakes").
//!
//! The server says so by how it refuses the woken agent's resume: it holds a session of this
//! device, and the proof is of another one. A server that restarted, or whose hold ran out, holds
//! none and answers `NotHeld` or `GraceExpired`, so neither a restart nor a sleep waits here.
//!
//! Signing in would end the browser's session under its page. So the account is left to it until
//! the page, which looks for this agent all the while, hands it back; and where no page comes
//! within `ReconnectPolicy::waits_for_a_page`, the agent signs in as it does after any drop. Only
//! the account that was refused waits.

use super::LOG_TARGET;
use crate::kernel::requests::connect_mode::LoginOrigin;
use crate::kernel::requests::signed_in::giver;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    AccountRecordKey, InternalServiceRequest, LeaseHolder, LeaseIntent,
};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{HealStep, Ratchet, ReattachRefusal};
use tokio::sync::watch;

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
enum State {
    #[default]
    Ours,
    Taken,
    /// Its page handed it back before the server's refusal was heard.
    HandedBack,
}

/// One per session, for as long as its link is down.
#[derive(Default)]
pub(crate) struct TakenOver(watch::Sender<State>);

impl TakenOver {
    pub(crate) fn step(&self, step: &HealStep) {
        match step {
            HealStep::Refused { reason } if holds_another_session(*reason) => {
                self.0.send_if_modified(|state| {
                    let ours = *state == State::Ours;
                    if ours {
                        *state = State::Taken;
                    }
                    ours
                });
            }
            HealStep::Reattached => self.settled(),
            _ => {}
        }
    }

    fn handed_back(&self) {
        self.0.send_replace(State::HandedBack);
    }

    /// The session is up, or goes on by itself: the next drop is judged afresh.
    pub(super) fn settled(&self) {
        self.0.send_replace(State::Ours);
    }

    fn state(&self) -> State {
        *self.0.borrow()
    }

    async fn until_handed_back(&self) {
        let mut seen = self.0.subscribe();
        // The sender lives as long as `self`.
        let _ = seen.wait_for(|state| *state != State::Taken).await;
    }
}

/// `UnknownEpoch` where the two sessions' links are at different counts, `ProofInvalid` where they
/// happen to be at the same one.
fn holds_another_session(reason: ReattachRefusal) -> bool {
    matches!(
        reason,
        ReattachRefusal::UnknownEpoch | ReattachRefusal::ProofInvalid
    )
}

/// Before `cid` is signed in again: how it then is. Returns at once unless it was taken over.
pub(super) async fn leave_it_to_its_page<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> LoginOrigin {
    let handoff = {
        let map = this.server_connection_map.read();
        map.get(&cid).map(|conn| conn.handoff.clone())
    };
    let Some(handoff) = handoff else {
        return LoginOrigin::AutomaticReconnect;
    };
    let taken = handoff.taken_over();
    match taken.state() {
        State::HandedBack => return LoginOrigin::HandedBack,
        State::Taken if giver(this) == LeaseHolder::InstalledAgent && had_a_page(this).await => {}
        State::Taken | State::Ours => return LoginOrigin::AutomaticReconnect,
    }
    let longest = this.reconnect_policy.waits_for_a_page;
    info!(target: LOG_TARGET, "[Reconnect] {cid}: another agent of this device signed in to it; left to that one's page for {longest:?}");
    match citadel_io::time::timeout(longest, taken.until_handed_back()).await {
        Ok(()) => {
            info!(target: LOG_TARGET, "[Reconnect] {cid}: handed back by its page");
            LoginOrigin::HandedBack
        }
        Err(_) => {
            warn!(target: LOG_TARGET, "[Reconnect] {cid}: no page handed it back; signing in");
            LoginOrigin::AutomaticReconnect
        }
    }
}

/// Whether a browser ever had a copy of this agent's accounts: a page gives the agent its lease.
/// One whose lease cannot be read may have had.
async fn had_a_page<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) -> bool {
    match this.handover_side() {
        Ok(side) => !matches!(side.lease().await, Ok(None)),
        Err(_) => false,
    }
}

/// The accounts a page hands to this agent with `request`.
pub(crate) fn given_with(request: &InternalServiceRequest) -> Vec<u64> {
    match request {
        InternalServiceRequest::ImportAccountRecords {
            records,
            lease: LeaseIntent::TakeLease { .. },
            ..
        } => records
            .records
            .iter()
            .filter_map(|record| match record.key {
                AccountRecordKey::Account { cid } if record.bytes.is_some() => Some(cid),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// A page handed `cids` over, and its own agent ended before it did. A session whose link is up
/// was not taken from this agent.
pub(crate) fn handed_back<T, R: Ratchet>(this: &CitadelWorkspaceService<T, R>, cids: &[u64]) {
    let map = this.server_connection_map.read();
    for conn in cids.iter().filter_map(|cid| map.get(cid)) {
        if conn.link != super::LinkState::Up || conn.heal.is_on() {
            conn.handoff.taken_over().handed_back();
        }
    }
}

#[cfg(test)]
#[path = "taken_over_tests.rs"]
mod tests;
