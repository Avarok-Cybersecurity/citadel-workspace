use crate::kernel::session_route::SessionRoute;
use crate::kernel::{session_wait, CitadelWorkspaceService};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    GroupEndNotification, GroupInviteNotification, GroupJoinRequestNotification,
    GroupMemberStateChangeNotification, GroupMembershipResponse, GroupMessageDroppedNotification,
    GroupRequestJoinDeclineResponse, GroupRequestJoinPendingNotification, InternalServiceResponse,
};
use citadel_sdk::prelude::{GroupBroadcast, GroupEvent, MessageGroupKey, NetworkError, Ratchet};

/// The SDK's `GroupBroadcast::MessageDropped`, for the UI. It reaches the agent by two
/// paths (the group channel, or a kernel `GroupEvent` when no channel is open), and both
/// build it here.
pub(crate) fn message_dropped(
    cid: u64,
    group_key: MessageGroupKey,
    sender: u64,
    reason: String,
) -> InternalServiceResponse {
    InternalServiceResponse::GroupMessageDroppedNotification(GroupMessageDroppedNotification {
        cid,
        group_key,
        sender,
        reason,
        request_id: None,
    })
}

/// Handles the event now, or once the session it is for is in the map (kernel/session_wait.rs).
pub(super) async fn once_mapped<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    event: GroupEvent,
) -> Result<(), NetworkError> {
    let cid = event.session_cid;
    let on_mapped = |this, event| async move { handle(&this, event).await };
    session_wait::once_session_mapped(this, cid, "GroupEvent", event, on_mapped, drop).await
}

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    group_event: GroupEvent,
) -> Result<(), NetworkError> {
    let server_connection_map = &this.server_connection_map;
    let group_broadcast = group_event.event;
    let implicated_cid = group_event.session_cid;
    let tcp_connection_map = &this.tx_to_localhost_clients;

    let mut server_connection_map = server_connection_map.write();
    if let Some(connection) = server_connection_map.get_mut(&implicated_cid) {
        // No channel gate: each of these answers this session's own request.
        let answer = super::group_answers::answer(implicated_cid, &group_broadcast, None);
        let response = match group_broadcast {
            _ if answer.is_some() => answer,
            GroupBroadcast::Invitation {
                sender: peer_cid,
                key: group_key,
            } => {
                // Kept whether or not a tab is here to see it: see kernel/pending_group_invites.rs.
                connection.pending_group_invites.record(group_key, peer_cid);
                Some(InternalServiceResponse::GroupInviteNotification(
                    GroupInviteNotification {
                        cid: implicated_cid,
                        peer_cid,
                        group_key,
                        request_id: None,
                    },
                ))
            }

            GroupBroadcast::RequestJoin {
                sender: peer_cid,
                key: group_key,
            } => connection
                .groups
                .get_mut(&group_key)
                .map(|_group_connection| {
                    InternalServiceResponse::GroupJoinRequestNotification(
                        GroupJoinRequestNotification {
                            cid: implicated_cid,
                            peer_cid,
                            group_key,
                            request_id: None,
                        },
                    )
                }),

            GroupBroadcast::AcceptMembership { target: _, key: _ } => None,

            GroupBroadcast::DeclineMembership { target: _, key } => {
                Some(InternalServiceResponse::GroupRequestJoinDeclineResponse(
                    GroupRequestJoinDeclineResponse {
                        cid: implicated_cid,
                        group_key: key,
                        request_id: None,
                    },
                ))
            }

            GroupBroadcast::Message {
                sender: peer_cid,
                key: group_key,
                id: _,
                message,
            } => super::group_heard::message(
                &connection.groups,
                implicated_cid,
                group_key,
                peer_cid,
                message.into_buffer().into(),
            ),

            // No channel gate: the usual reason this session could not read the message
            // is that it holds no channel (no key) for the group yet.
            GroupBroadcast::MessageDropped {
                key,
                sender,
                reason,
            } => Some(message_dropped(implicated_cid, key, sender, reason)),

            GroupBroadcast::MemberStateChanged {
                key: group_key,
                state,
            } => Some(InternalServiceResponse::GroupMemberStateChangeNotification(
                GroupMemberStateChangeNotification {
                    cid: implicated_cid,
                    group_key,
                    state,
                    request_id: None,
                },
            )),

            // Taken leaves are answered above (group_answers); a refused one is not reported.
            GroupBroadcast::LeaveRoomResponse { .. } => None,

            GroupBroadcast::EndResponse {
                key: group_key,
                success,
            } => {
                // The group is gone, whoever ended it. `leave()`/`end()` only
                // cover departures THIS session initiates; without this the
                // channel entry outlived the group and a later GroupMessage to
                // it was answered with success.
                if success {
                    let _ = connection.groups.mark_departed(&group_key);
                    connection.pending_group_invites.settle(&group_key);
                }
                Some(InternalServiceResponse::GroupEndNotification(
                    GroupEndNotification {
                        cid: implicated_cid,
                        group_key,
                        success,
                        request_id: None,
                    },
                ))
            }

            GroupBroadcast::Disconnected {
                key: group_key,
                reason,
            } => super::group_heard::disconnected(
                &mut connection.groups,
                &mut connection.pending_group_invites,
                implicated_cid,
                group_key,
                reason,
            ),

            GroupBroadcast::AddResponse {
                key: _group_key,
                failed_to_invite_list: _failed_to_invite_list,
            } => None,

            GroupBroadcast::AcceptMembershipResponse { key, success } => {
                connection.groups.get_mut(&key).map(|_group_connection| {
                    InternalServiceResponse::GroupMembershipResponse(GroupMembershipResponse {
                        cid: implicated_cid,
                        group_key: key,
                        success,
                        request_id: None,
                    })
                })
            }

            GroupBroadcast::KickResponse {
                key: _group_key,
                success: _success,
            } => None,

            GroupBroadcast::ListResponse {
                groups: _group_list,
            } => None,

            GroupBroadcast::CreateResponse { key: _group_key } => None,

            GroupBroadcast::GroupNonExists { key: group_key } => {
                connection.pending_group_invites.settle(&group_key);
                None
            }

            GroupBroadcast::RequestJoinPending { result, key } => Some(
                InternalServiceResponse::GroupRequestJoinPendingNotification(
                    GroupRequestJoinPendingNotification {
                        cid: implicated_cid,
                        group_key: key,
                        result,
                        request_id: None,
                    },
                ),
            ),

            _ => None,
        };
        match response {
            Some(internal_service_response) => {
                if let Some(connection) = server_connection_map.get_mut(&implicated_cid) {
                    let subscribers = connection.subscribers.clone();
                    drop(server_connection_map);
                    this.notice_for(&internal_service_response);
                    SessionRoute::new(subscribers, tcp_connection_map.clone())
                        .send(internal_service_response);
                }
            }
            None => {
                citadel_sdk::logging::warn!(target: "citadel", "No handler generated for GroupBroadcast")
            }
        }
    }

    Ok(())
}
