//! What the server held for this account while it was offline, handed over at sign-in.
//!
//! The server holds two kinds (citadel_proto `peer/mailbox.rs`): someone's request to connect, and
//! what was said about a group: an invitation, that it ended, who left it, who owns it now. Each is
//! the same signal a member who is online is sent, so it is handled as that one is. A kind that is
//! not read here is gone: the server lets go of mail once the sign-in that carried it is confirmed.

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
                    |this, event| async move { peer_event::handle(&this, event).await },
                    drop,
                )
                .await?;
            }
            other => warn!(target: "citadel", "Unhandled mail: {other:?}"),
        }
    }
    Ok(())
}
