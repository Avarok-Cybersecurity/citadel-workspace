//! A session that left a group can join it again and speak in it.
//!
//! FOLLOW-UP for the next agent release (agent/SDK work), ignored until then.
//!
//! The UI met this in the Compute Pool (UI run 49088609979): a second window of
//! B's session left the pool's topic group while the first window still ran the
//! app, and B's sends failed from then on ("Could Not Message Group - Group
//! Connection not found"). The UI no longer sends that leave while another tab
//! holds the group (citadel-workspaces multi-instance/group-holds.ts), but a
//! session that really left -- every tab closed the app, then one opens it
//! again -- still cannot get back in:
//!
//!  - the agent's `GroupLeave` handler calls `group_sender.leave()`, and
//!    `GroupChannels::get` skips a departed sender, so the old entry is dead;
//!  - the SDK keeps the left group's state for the session, so a fresh
//!    `GroupRequestJoin` does not open a new channel, and no
//!    `GroupChannelCreateSuccess` arrives to replace the dead entry.
//!
//! The fix belongs below the UI: either the SDK drops a left group's state
//! for the session, or the agent re-opens the channel on a rejoin. This test is
//! the acceptance check for either. Run it with `--ignored`.
//!
//! Observed on this branch (2026-12-13): the leave succeeds, the owner is asked
//! and admits the member, and then no `GroupChannelCreateSuccess` arrives (the
//! assertion "admitted again, but the member's agent opened no channel"). The UI
//! counts a joiner as in only once that channel opens (topic-admission.ts), so
//! a fix that reuses the old channel must still announce it.

#[cfg(test)]
mod tests {
    use crate::common::group::{joined_group_on_one_service, recv_until, OneServiceGroup};
    use crate::common::group_send::group_message_answered;
    use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
    use std::error::Error;
    use std::time::Duration;
    use uuid::Uuid;

    /// Each step of the rejoin answers in well under this when it works.
    const STEP: Duration = Duration::from_secs(20);

    #[tokio::test]
    #[ignore = "agent/SDK follow-up: the SDK keeps a left group's state, so a rejoin opens no channel"]
    async fn a_member_that_left_joins_again_and_speaks() -> Result<(), Box<dyn Error>> {
        let OneServiceGroup {
            service_addr: _,
            owner: (owner_tx, mut owner_rx, owner_cid),
            member: (member_tx, mut member_rx, member_cid),
            group_key,
        } = joined_group_on_one_service("rejoinleft").await?;

        // Control: the member speaks in the group before leaving.
        let before =
            group_message_answered(&member_tx, &mut member_rx, member_cid, group_key, b"before")
                .await;
        assert!(
            matches!(before, InternalServiceResponse::GroupMessageSuccess(_)),
            "control: {before:?}"
        );

        let leave_id = Uuid::new_v4();
        member_tx.send(InternalServiceRequest::GroupLeave {
            cid: member_cid,
            group_key,
            request_id: leave_id,
        })?;
        let left = recv_until(&mut member_rx, "GroupLeave answer", |r| match r {
            InternalServiceResponse::GroupLeaveSuccess(s) => s.request_id == Some(leave_id),
            InternalServiceResponse::GroupLeaveFailure(f) => f.request_id == Some(leave_id),
            _ => false,
        })
        .await;
        assert!(
            matches!(left, InternalServiceResponse::GroupLeaveSuccess(_)),
            "could not leave: {left:?}"
        );

        member_tx.send(InternalServiceRequest::GroupRequestJoin {
            cid: member_cid,
            group_key,
            request_id: Uuid::new_v4(),
        })?;
        let asked = tokio::time::timeout(STEP, recv_until(&mut owner_rx, "GroupJoinRequestNotification", |r| {
            matches!(r, InternalServiceResponse::GroupJoinRequestNotification(n) if n.peer_cid == member_cid && n.group_key == group_key)
        }))
        .await;
        assert!(
            asked.is_ok(),
            "the owner was never asked to admit the member again"
        );
        owner_tx.send(InternalServiceRequest::GroupRespondRequest {
            cid: owner_cid,
            peer_cid: member_cid,
            group_key,
            response: true,
            request_id: Uuid::new_v4(),
            invitation: false,
        })?;

        let reopened = tokio::time::timeout(STEP, recv_until(&mut member_rx, "GroupChannelCreateSuccess", |r| {
            matches!(r, InternalServiceResponse::GroupChannelCreateSuccess(s) if s.group_key == group_key)
        }))
        .await;
        assert!(
            reopened.is_ok(),
            "admitted again, but the member's agent opened no channel for the group"
        );

        let after =
            group_message_answered(&member_tx, &mut member_rx, member_cid, group_key, b"after")
                .await;
        assert!(
            matches!(after, InternalServiceResponse::GroupMessageSuccess(_)),
            "back in the group, but the member cannot speak in it: {after:?}"
        );
        Ok(())
    }
}
