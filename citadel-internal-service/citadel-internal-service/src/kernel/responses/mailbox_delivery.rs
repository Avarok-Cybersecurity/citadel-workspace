//! What the server held for this account while it was offline, handed over at sign-in.
//!
//! An invitation to a group, or that its group ended, is the same broadcast the server sends to a
//! member who is online, so it is handled as that one is. It was let go here unread, so someone
//! invited while offline never heard of it.

use super::group_event;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{
    GroupEvent, MailboxDelivery, MailboxTransfer, NetworkError, PeerSignal, Ratchet, Ticket,
};

pub(super) async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    mail: MailboxDelivery,
) -> Result<(), NetworkError> {
    let MailboxTransfer::Signals(signals) = mail.items;
    for signal in signals {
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
            other => warn!(target: "citadel", "Unhandled mail: {other:?}"),
        }
    }
    Ok(())
}
