//! Asking the server again about the installs a member holds app sessions for, when what it said
//! may no longer hold: it told of a change, or the link it would have told of one on was down.
//! One check per member at a time; a change during a check causes one more. A question without an
//! answer withdraws nothing: the session stays, and the next change asks again.

use super::AppSessions;
use crate::kernel::apps::net::authority::KernelGrant;
use crate::kernel::apps::net::grants::GrantFault;
use citadel_internal_service_types::AppSessionState;
use citadel_sdk::logging::info;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::future::Future;

#[derive(Default)]
struct Member {
    changes: u64,
    checking: bool,
    again: bool,
}

#[derive(Default)]
pub(crate) struct Rechecks {
    members: Mutex<HashMap<u64, Member>>,
}

impl Rechecks {
    /// Something changed for `member_cid`. Whether the caller is to start a check: not while one
    /// runs, which then goes round once more.
    pub(crate) fn changed(&self, member_cid: u64) -> bool {
        let mut members = self.members.lock();
        let member = members.entry(member_cid).or_default();
        member.changes = member.changes.wrapping_add(1);
        member.again = member.checking;
        !std::mem::replace(&mut member.checking, true)
    }

    /// How many changes there have been, for an open to see whether one came while it ran.
    pub(crate) fn changes(&self, member_cid: u64) -> u64 {
        let members = self.members.lock();
        members.get(&member_cid).map_or(0, |m| m.changes)
    }

    /// The check went round: whether it is to go round again. If not, it is over.
    fn again(&self, member_cid: u64) -> bool {
        let mut members = self.members.lock();
        let Some(member) = members.get_mut(&member_cid) else {
            return false;
        };
        member.checking = std::mem::take(&mut member.again);
        member.checking
    }
}

/// The check `Rechecks::changed` asked for. `ask` puts the question to the server anew; `tell`
/// is handed what the member's windows are to hear.
pub(crate) async fn run<Asked>(
    sessions: &AppSessions,
    member_cid: u64,
    ask: impl Fn(String) -> Asked,
    tell: impl Fn(AppSessionState),
) where
    Asked: Future<Output = Result<Option<KernelGrant>, GrantFault>>,
{
    loop {
        for install_id in sessions.installs_of(member_cid) {
            match ask(install_id.clone()).await {
                Ok(grant) => sessions
                    .apply_grant(member_cid, &install_id, grant.as_ref())
                    .into_iter()
                    .for_each(&tell),
                Err(fault) => {
                    info!(target: "citadel", "[APP-SESSION] {member_cid} {install_id}: kept, the server did not answer: {fault:?}");
                }
            }
        }
        if !sessions.rechecks.again(member_cid) {
            return;
        }
    }
}

#[cfg(test)]
#[path = "recheck_tests.rs"]
mod tests;
