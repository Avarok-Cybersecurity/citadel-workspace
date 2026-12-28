//! A refusal a test sends by hand through its node, as an end that still names an earlier
//! ticket would, and the wait for the server to have relayed it.

use crate::group::Events;
use crate::unanswered_exchange::TOLD_WITHIN;
use citadel_io::tokio;
use citadel_sdk::prelude::*;

/// A refusal of the exchange itself, as an end gives an accept that answers no dial of its.
pub const NO_SUCH_DIAL: &str = "No dial to this peer is in progress";

/// Refuses `ticket` toward the peer `link` names, through the server.
pub async fn refuses(
    remote: &NodeRemote<StackedRatchet>,
    session_cid: u64,
    link: PeerConnectionType,
    ticket: Ticket,
) -> Result<(), NetworkError> {
    let refusal = PeerSignal::SignalError {
        ticket,
        error: NO_SUCH_DIAL.to_string(),
        peer_connection_type: link,
    };
    let command = NodeRequest::PeerCommand(PeerCommand {
        session_cid,
        command: refusal,
    });
    remote.send_with_custom_ticket(ticket, command).await
}

/// Waits until `refusals` of the peer's hand-sent refusals were relayed to this end.
pub async fn hears_refusals(events: &mut Events, refusals: usize) {
    let heard = async {
        let mut left = refusals;
        while left > 0 {
            match events.recv().await {
                Some(NodeResult::PeerEvent(PeerEvent {
                    event: PeerSignal::SignalError { error, .. },
                    ..
                })) if error == NO_SUCH_DIAL => left -= 1,
                Some(_) => {}
                None => panic!("the event stream ended before the refusal"),
            }
        }
    };
    tokio::time::timeout(TOLD_WITHIN, heard)
        .await
        .expect("the refusal was never relayed to this end");
}
