//! Each step the shell asks for, carried out. A seat refused or unproven goes back to the shell
//! as an event, never to the negotiator (rule 2).

use super::{coordinates, fresh_nonce, Ends, Seats};
use crate::datagram_pair::PairGrant;
use citadel_io::egress_use::{for_use, Use};
use citadel_io::time::Instant;
use citadel_negotiation::settings::DatagramPair;
use citadel_negotiation::Input;
use citadel_proto::prelude::*;
use std::time::Duration;

pub(super) async fn carry<R: Ratchet>(
    step: PairStep,
    ends: &Ends<R>,
    seats: &mut Seats,
    inputs: &mut Vec<Input<DatagramPair>>,
    events: &mut Vec<PairEvent>,
) {
    let peer = ends.cids.1;
    match step {
        PairStep::Propose(value) => inputs.push(Input::Request(value)),
        PairStep::MintOpening => {
            let nonce = fresh_nonce();
            let grant = ends.io.seat(peer, nonce.clone(), None).await;
            let minted = grant.as_ref().map(|g| coordinates(nonce, g));
            seats.held = grant;
            events.push(PairEvent::Minted(minted));
        }
        PairStep::TakeSeat {
            coordinates,
            minted,
        } => {
            let grant = match minted {
                true => seats.held.take(),
                false => ask(ends, &coordinates).await,
            };
            let taken = match grant {
                Some(grant) => sit(ends, &grant).await,
                None => None,
            };
            let ok = taken.is_some();
            seats.current = taken;
            events.push(PairEvent::SeatTaken(ok));
        }
        PairStep::Renew(coordinates) => {
            // A renewal that fails leaves the old session carrying until its own end.
            if let Some(grant) = ask(ends, &coordinates).await {
                if let Some(renewed) = sit(ends, &grant).await {
                    seats.retiring = seats.current.replace(renewed).map(|(old, _)| old);
                }
            }
        }
        PairStep::CloseSeat => super::close(seats),
    }
}

async fn ask<R: Ratchet>(ends: &Ends<R>, at: &PairCoordinates) -> Option<PairGrant> {
    let relay = Some(at.relay_id.clone());
    let grant = ends.io.seat(ends.cids.1, at.nonce.clone(), relay).await?;
    // A grant on another relay than the pair's is not this pair's seat.
    (grant.relay_id == at.relay_id).then_some(grant)
}

/// Opens and proves the seat, hands it to the connection, and says when to renew it.
async fn sit<R: Ratchet>(ends: &Ends<R>, grant: &PairGrant) -> Option<(PairDatagrams, Instant)> {
    let pair = Use::Peer {
        session_cid: ends.cids.0,
        peer_cid: ends.cids.1,
    };
    let seat = match for_use(pair, open_pair_seat(&grant.seat, &ends.client)).await {
        Ok(seat) => seat,
        Err(why) => {
            log::info!(target: "citadel", "Datagram pair seat with peer {} not taken: {why:?}", ends.cids.1);
            return None;
        }
    };
    let request = NodeRequest::AttachDatagramPair(AttachDatagramPair {
        session_cid: ends.cids.0,
        peer_cid: ends.cids.1,
        seat: seat.clone(),
        server_policy: ends.io.server_policy(),
    });
    if ends.remote.send(request).await.is_err() {
        seat.close();
        return None;
    }
    let now = citadel_io::time::SystemTime::now()
        .duration_since(citadel_io::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default();
    let due = renew_at(now, grant.expires_at, grant.renew_by).saturating_sub(now);
    Some((seat, Instant::now() + Duration::from_secs(due)))
}
