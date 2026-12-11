//! What the server held for this account while it was offline, handed over at sign-in.
//!
//! The server holds two kinds (citadel_proto `peer/mailbox.rs`): someone's request to connect, and
//! what was said about a group: an invitation, that it ended, who left it, who owns it now. Each is
//! the same signal a member who is online is sent, so it is handled as that one is. A kind that is
//! not read here is gone: the server lets go of mail once the sign-in that carried it is confirmed.
//!
//! A server older than citadel_proto's `standing_requests.rs` holds every repeat of a request (the
//! app repeats it every five minutes), and one the two have since connected over. Each would raise
//! a notice of its own, so each person asks once here, and one already connected does not ask.

use super::{group_event, peer_event};
use crate::kernel::session_wait;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{
    GroupEvent, MailboxDelivery, MailboxTransfer, NetworkError, PeerEvent, PeerSignal, Ratchet,
    Ticket,
};

pub(super) async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    mail: MailboxDelivery,
) -> Result<(), NetworkError> {
    let MailboxTransfer::Signals(signals) = mail.items;
    for signal in last_request_of_each(signals) {
        match signal {
            PeerSignal::BroadcastConnected {
                group_broadcast, ..
            } => {
                let event = GroupEvent {
                    session_cid: mail.session_cid,
                    // It answers nothing this session asked.
                    ticket: mail.ticket_opt.unwrap_or(Ticket(0)),
                    event: group_broadcast,
                };
                group_event::once_mapped(this, event).await?;
            }
            signal @ PeerSignal::PostRegister { ticket_opt, .. } => {
                let event = PeerEvent {
                    ticket: ticket_opt.unwrap_or(Ticket(0)),
                    event: signal,
                    session_cid: mail.session_cid,
                };
                session_wait::once_session_mapped(
                    this,
                    mail.session_cid,
                    "PeerEvent",
                    event,
                    |this, event| async move {
                        if already_connected(&this, &event).await? {
                            return Ok(());
                        }
                        peer_event::handle(&this, event).await
                    },
                    drop,
                )
                .await?;
            }
            other => warn!(target: "citadel", "Unhandled mail: {other:?}"),
        }
    }
    Ok(())
}

fn asker(signal: &PeerSignal) -> Option<u64> {
    match signal {
        PeerSignal::PostRegister { peer_conn_type, .. } => {
            Some(peer_conn_type.get_original_session_cid())
        }
        _ => None,
    }
}

/// `signals` in order, without a request that its asker sent again later in them.
fn last_request_of_each(signals: Vec<PeerSignal>) -> Vec<PeerSignal> {
    let askers: Vec<Option<u64>> = signals.iter().map(asker).collect();
    signals
        .into_iter()
        .enumerate()
        .filter(|(at, _)| askers[*at].is_none() || !askers[at + 1..].contains(&askers[*at]))
        .map(|(_, signal)| signal)
        .collect()
}

async fn already_connected<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    event: &PeerEvent,
) -> Result<bool, NetworkError> {
    let remote = this.remote();
    let peers = remote
        .account_manager()
        .get_hyperlan_peer_list(event.session_cid)
        .await?
        .unwrap_or_default();
    Ok(asker(&event.event).is_some_and(|asker| peers.contains(&asker)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_sdk::prelude::PeerConnectionType;

    fn asks(session_cid: u64, ticket: u128) -> PeerSignal {
        PeerSignal::PostRegister {
            peer_conn_type: PeerConnectionType::LocalGroupPeer {
                session_cid,
                peer_cid: 9,
            },
            inviter_username: format!("asker {session_cid}"),
            invitee_username: None,
            ticket_opt: Some(Ticket(ticket)),
            invitee_response: None,
        }
    }

    /// Control: hand `signals` on as they came -> three requests from 1, so three notices.
    #[test]
    fn someone_who_asked_again_and_again_asks_once_with_their_latest_request() {
        let mail = vec![
            asks(1, 10),
            asks(2, 20),
            asks(1, 11),
            PeerSignal::SignalReceived { ticket: Ticket(5) },
            asks(1, 12),
        ];
        let read: Vec<(Option<u64>, Option<Ticket>)> = last_request_of_each(mail)
            .iter()
            .map(|signal| {
                let ticket = match signal {
                    PeerSignal::PostRegister { ticket_opt, .. } => *ticket_opt,
                    _ => None,
                };
                (asker(signal), ticket)
            })
            .collect();
        assert_eq!(
            read,
            [
                (Some(2), Some(Ticket(20))),
                (None, None),
                (Some(1), Some(Ticket(12)))
            ]
        );
    }
}
