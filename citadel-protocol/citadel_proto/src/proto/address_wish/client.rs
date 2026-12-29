//! The client's part: it says its wish at each sign-in and healed link and whenever the program
//! asks, and tells the kernel whether the server keeps it (`PeerSignal::AddressWish` with `kept`).

use super::{no_nat, server_answers};
use crate::error::NetworkError;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::{NodeResult, PeerEvent};
use crate::proto::outbound_sender::OutboundPrimaryStreamSender;
use crate::proto::packet_crafter::peer_cmd::{craft_peer_signal, C2S_IDENTITY_CID};
use crate::proto::peer::peer_layer::PeerSignal;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::random_bytes;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::{error, ErrorCode};
use citadel_types::crypto::SecurityLevel;
use citadel_wire::nat_identification::NatType;
use std::time::Duration;

/// How long signals wait for the answer. The server takes a session's wish up before any signal
/// after it, so a signal that leaves unanswered still follows it.
const ANSWER_WITHIN: Duration = Duration::from_secs(10);

/// Whether the account's own connections hide its address.
#[cfg(not(target_family = "wasm"))]
fn wished(session_cid: u64) -> bool {
    citadel_io::egress::hides_address_of(session_cid)
}

#[cfg(target_family = "wasm")]
fn wished(_session_cid: u64) -> bool {
    false
}

/// This node's NAT, as far as the account of `session` tells other members of it.
pub(crate) fn nat_given<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) -> NatType {
    match session.session_cid.get().is_some_and(wished) {
        true => no_nat(),
        false => session.local_nat_type.clone(),
    }
}

/// Before a session that just signed in can be used: with the wish on, no signal of it leaves
/// until its server has answered. Said with [`Saying::say`] once its channel is open.
pub(crate) fn before_first_signal<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    cid: u64,
) -> Option<Saying> {
    if !wished(cid) {
        return None;
    }
    let ticket = Ticket(u128::from_be_bytes(random_bytes()));
    Saying::begin(session, true, ticket)
}

/// The session's link healed: its wish, if it has one, is said again.
pub(crate) fn on_healed<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    let saying = session
        .session_cid
        .get()
        .and_then(|cid| before_first_signal(session, cid));
    if let Some(Err(err)) = saying.map(|saying| saying.say(session, SecurityLevel::Standard)) {
        log::warn!(target: "citadel", "The address wish could not be said again: {err}");
    }
}

/// The program asks with `ticket`: the wish as it is on this node.
pub(crate) fn on_asked<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    ticket: Ticket,
    level: SecurityLevel,
) -> Result<(), NetworkError> {
    let cid = session
        .session_cid
        .get()
        .ok_or_else(|| error!(ErrorCode::SessionImplicatedCidNotSet))?;
    let withhold = wished(cid);
    match Saying::begin(session, withhold, ticket) {
        Some(saying) => saying.say(session, level),
        None => tell(session, ticket, withhold, false),
    }
}

/// The server's answer: what waited on it leaves.
pub(crate) fn on_answer<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    ticket: Ticket,
) {
    if let Some(stream) = session.to_primary_stream.as_ref() {
        let _ = stream.end_signal_hold(ticket);
    }
}

/// A wish about to be said.
#[must_use]
pub(crate) struct Saying {
    withhold: bool,
    ticket: Ticket,
    stream: OutboundPrimaryStreamSender,
}

impl Saying {
    /// `None` when the server is too old to be asked: nothing then waits.
    fn begin<R: Ratchet, T: PlatformOps>(
        session: &CitadelSession<R, T>,
        withhold: bool,
        ticket: Ticket,
    ) -> Option<Self> {
        let version = inner_state!(session.state_container).adjacent_protocol_version;
        let stream = session.to_primary_stream.clone()?;
        if !server_answers(version) {
            return None;
        }
        if withhold {
            stream.hold_signals(ticket);
        }
        Some(Self {
            withhold,
            ticket,
            stream,
        })
    }

    pub(crate) fn say<R: Ratchet, T: PlatformOps>(
        self,
        session: &CitadelSession<R, T>,
        level: SecurityLevel,
    ) -> Result<(), NetworkError> {
        let session_cid = session
            .session_cid
            .get()
            .ok_or_else(|| error!(ErrorCode::SessionImplicatedCidNotSet))?;
        let ratchet = inner_state!(session.state_container)
            .get_endpoint_container(C2S_IDENTITY_CID)?
            .ratchet_manager
            .get_ratchet(None)
            .ok_or_else(|| error!(ErrorCode::SessionRatchetMissingForEndpoint))?;
        let signal = PeerSignal::AddressWish {
            session_cid,
            withhold: self.withhold,
            kept: None,
        };
        let now = session.time_tracker.get_global_time_ns();
        let packet = craft_peer_signal(&ratchet, signal, self.ticket, now, level)?;
        self.stream
            .send_past_hold(packet)
            .map_err(|err| NetworkError::generic(err.to_string()))?;
        if self.withhold {
            let session = session.as_weak();
            spawn!(async move {
                citadel_io::time::sleep(ANSWER_WITHIN).await;
                if self.stream.end_signal_hold(self.ticket) {
                    if let Some(session) = CitadelSession::upgrade_weak(&session) {
                        let _ = tell(&session, self.ticket, true, false);
                    }
                }
            });
        }
        Ok(())
    }
}

fn tell<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    ticket: Ticket,
    withhold: bool,
    kept: bool,
) -> Result<(), NetworkError> {
    let session_cid = session
        .session_cid
        .get()
        .ok_or_else(|| error!(ErrorCode::SessionImplicatedCidNotSet))?;
    let event = PeerSignal::AddressWish {
        session_cid,
        withhold,
        kept: Some(kept),
    };
    session
        .send_to_kernel(NodeResult::PeerEvent(PeerEvent {
            event,
            ticket,
            session_cid,
        }))
        .map_err(|err| NetworkError::generic(err.to_string()))
}
