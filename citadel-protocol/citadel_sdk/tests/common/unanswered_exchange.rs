//! What the two ends do in the tests of a key exchange whose stage gets no answer, or a late one
//! (`exchange_rig` runs them). The responder answers offers itself, on their tickets, so a test
//! decides when.

use crate::dials::{next_offer, settings};
use crate::group::Events;
#[allow(unused_imports)]
pub use crate::helpers::exchange_rig::{
    run, run_with_a_dialler_that_refuses_nothing, run_with_a_responder_that_refuses_nothing,
    run_with_a_server_that_ends_exchanges, run_with_an_earlier_server, Done,
};
use citadel_io::tokio;
use citadel_sdk::prelude::*;
use citadel_sdk::test_common::wait_for_peers;
use futures::StreamExt;
use std::time::Duration;

/// `PEER_CMD`, `SIGNAL`: the header of a frame that carries a peer signal.
pub const PEER_SIGNAL: (u8, u8) = (7, 0);
/// The stage limit is 30 s; whoever waits on an exchange hears of its end within this.
pub const TOLD_WITHIN: Duration = Duration::from_secs(45);

pub fn level() -> SecurityLevel {
    SecurityLevel::Standard
}

/// Accepts `offer` on its ticket; that ticket.
pub async fn accept(
    remote: &NodeRemote<StackedRatchet>,
    session_cid: u64,
    offer: PeerSignal,
) -> Result<Ticket, NetworkError> {
    let PeerSignal::PostConnect {
        peer_conn_type,
        ticket_opt: Some(ticket),
        ..
    } = offer
    else {
        panic!("an offer carries its ticket");
    };
    let accept = PeerSignal::PostConnect {
        peer_conn_type: peer_conn_type.reverse(),
        ticket_opt: Some(ticket),
        invitee_response: Some(PeerResponse::Accept(None)),
        session_security_settings: settings(level()),
        udp_mode: UdpMode::Disabled,
        session_password: None,
    };
    let command = NodeRequest::PeerCommand(PeerCommand {
        session_cid,
        command: accept,
    });
    remote.send_with_custom_ticket(ticket, command).await?;
    Ok(ticket)
}

/// Waits for the next offer, runs `before_the_accept`, and accepts it; its ticket.
pub async fn accepts(
    remote: &NodeRemote<StackedRatchet>,
    session_cid: u64,
    events: &mut Events,
    before_the_accept: impl FnOnce(),
) -> Result<Ticket, NetworkError> {
    let offer = next_offer(events).await;
    before_the_accept();
    accept(remote, session_cid, offer).await
}

/// The channel of the peer's dial: accepted when it is offered. A server that still has a dial of
/// this end's to that peer answers the two with each other, and nothing is offered.
pub async fn channel_of_the_peers_dial(
    remote: &NodeRemote<StackedRatchet>,
    session_cid: u64,
    events: &mut Events,
) -> Result<PeerChannel<StackedRatchet>, NetworkError> {
    let channel = async {
        while let Some(event) = events.recv().await {
            match event {
                NodeResult::PeerChannelCreated(created) => return Ok(*created.channel),
                NodeResult::PeerEvent(PeerEvent {
                    event:
                        offer @ PeerSignal::PostConnect {
                            invitee_response: None,
                            ..
                        },
                    ..
                }) => {
                    let _ = accept(remote, session_cid, offer).await?;
                }
                _ => {}
            }
        }
        panic!("the event stream ended before a channel");
    };
    tokio::time::timeout(TOLD_WITHIN, channel)
        .await
        .expect("no channel reached this end")
}

/// The error of the next refusal this end's kernel is given on `ticket`.
pub async fn refused_on(events: &mut Events, ticket: Ticket) -> String {
    let refused = async {
        while let Some(event) = events.recv().await {
            if let NodeResult::PeerEvent(PeerEvent {
                event: PeerSignal::SignalError { error, .. },
                ticket: on,
                ..
            }) = event
            {
                if on == ticket {
                    return error;
                }
            }
        }
        panic!("the event stream ended before a refusal on {ticket:?}");
    };
    tokio::time::timeout(TOLD_WITHIN, refused)
        .await
        .expect("this end was never told its exchange ended")
}

/// The next channel this end's kernel is given.
pub async fn next_channel(events: &mut Events) -> PeerChannel<StackedRatchet> {
    let channel = async {
        while let Some(event) = events.recv().await {
            if let NodeResult::PeerChannelCreated(created) = event {
                return *created.channel;
            }
        }
        panic!("the event stream ended before a channel");
    };
    tokio::time::timeout(TOLD_WITHIN, channel)
        .await
        .expect("no channel reached this end")
}

/// Sends `says` over the link and reads `hears` from it: both ends hold the same keys.
pub async fn says_and_hears(
    channel: PeerChannel<StackedRatchet>,
    says: &[u8],
    hears: &[u8],
) -> Result<(), NetworkError> {
    let (mut tx, mut rx) = channel.split();
    tx.send(SecBuffer::from(says)).await?;
    let got = tokio::time::timeout(TOLD_WITHIN, rx.next())
        .await
        .expect("nothing came over the link")
        .expect("the link ended");
    assert_eq!(got.as_ref(), hears);
    // Dropping the channel ends the link: not before the peer has heard this end too.
    wait_for_peers().await;
    Ok(())
}
