//! MediaOpen: the only media handler that can wait, and therefore the only one
//! that must survive races with MediaClose, with concurrent opens, and with the
//! peer re-handshaking. The discipline: decide everything possible under one
//! lock; when a wait is unavoidable, capture `media_generation` first and
//! refuse to commit if it moved.

use super::commit::{finish_first_open, rebuild_after_stale, start_session};
use super::{failed, opened};
use crate::kernel::media::{self, PeerMediaSession, UdpState, UDP_WAIT};
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::logging::info;
use citadel_sdk::prelude::{Ratchet, UdpChannel};
use tokio::sync::oneshot::Receiver as OneshotReceiver;
use uuid::Uuid;

/// What the first locked inspection decided. Only the paths that must await
/// leave the lock; both re-validate the generation before committing.
enum OpenPath<R: Ratchet> {
    // Boxed: a response can be hundreds of bytes and would otherwise size the
    // whole enum (clippy::large_enum_variant).
    Done(Box<InternalServiceResponse>),
    AwaitChannel {
        /// Every outstanding offer; the open races them. See `UdpState`'s
        /// header for why there can be more than one.
        rxs: Vec<OneshotReceiver<UdpChannel<R>>>,
        generation: u64,
    },
    RebuildStale {
        session: Box<PeerMediaSession<R>>,
        generation: u64,
    },
}

pub async fn handle_open<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::MediaOpen {
        request_id,
        cid,
        peer_cid,
        turn,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };

    // Both lanes to this client, resolved together: a session with one and not
    // the other could deliver control but no media, or the reverse.
    let media_lane = this.media_lanes.read().get(&uuid).cloned();
    let to_client = this.tx_to_localhost_clients.read().get(&uuid).cloned();
    let (Some(to_client), Some(media_lane)) = (to_client, media_lane) else {
        return Some(HandledRequestResult {
            response: failed(cid, peer_cid, request_id, "client is gone".to_string()),
            uuid,
        });
    };
    if let Some(turn) = turn.as_ref() {
        super::relay::refresh(this, cid, peer_cid, turn).await;
    }
    if let Some((reason, refusal)) = super::path_gate::media_path_refusal(this, cid, peer_cid) {
        let reason = reason.to_string();
        return Some(HandledRequestResult {
            response: super::refused(cid, peer_cid, request_id, reason, refusal),
            uuid,
        });
    }

    let path = {
        let hold = super::commit::hold_route(this, cid, peer_cid);
        let mut map = this.server_connection_map.write();
        let transfer = super::redial::transfer_moving(map.get(&cid), peer_cid);
        let Some(peer) = map
            .get_mut(&cid)
            .and_then(|conn| conn.peers.get_mut(&peer_cid))
        else {
            // Mid-re-dial for a UDP channel the link is briefly absent: the call waits for it.
            let response = if super::redial::under_way(this, cid, peer_cid) {
                let (reason, refusal) = super::redial::refusal_while_under_way();
                super::refused(cid, peer_cid, request_id, reason.to_string(), refusal)
            } else {
                failed(
                    cid,
                    peer_cid,
                    request_id,
                    format!("no peer connection to {peer_cid}; connect before starting a call"),
                )
            };
            return Some(HandledRequestResult { response, uuid });
        };

        if let Some(session) = peer.media.as_ref() {
            // Idempotent only when the existing session can still deliver both ways. After
            // a WebSocket reconnect the pump has exited (its client sender died), the
            // outbound sender may have ended with its route, and/or the requester holds a
            // fresh uuid; confirming such a session would produce a one-way call, so it is
            // torn down and rebuilt.
            if session.can_deliver() && session.owner() == uuid {
                info!(target: "citadel", "[Media] session already open cid={cid} peer_cid={peer_cid}");
                OpenPath::Done(Box::new(opened(cid, peer_cid, request_id)))
            } else {
                info!(target: "citadel", "[Media] rebuilding stale session cid={cid} peer_cid={peer_cid}");
                peer.media_generation += 1;
                let generation = peer.media_generation;
                let session = peer.media.take().expect("checked Some above");
                OpenPath::RebuildStale {
                    session,
                    generation,
                }
            }
        } else {
            match std::mem::replace(&mut peer.udp, UdpState::opening()) {
                UdpState::Pending(mut rxs) => {
                    // A channel the SDK restores while this open waits joins its race.
                    let (late, late_rx) = media::LateOffer::armed();
                    rxs.push(late_rx);
                    peer.udp = UdpState::Opening { late };
                    // Claimed before the await so a close arriving from a stale
                    // connection can tell whose open it would be cancelling.
                    peer.media_pending_owner = Some(uuid);
                    OpenPath::AwaitChannel {
                        rxs,
                        generation: peer.media_generation,
                    }
                }
                // Reopen on parked halves: nothing to wait for, so the whole
                // open commits under this one lock and cannot race a close.
                // Parked halves whose channel ended while no call used them (its route was left)
                // carry nothing: as a link with no channel, below.
                UdpState::Idle { tx, rx: _ended } if media::ended(&tx) => {
                    peer.udp = UdpState::Unavailable;
                    let (reason, refusal) =
                        super::redial::no_channel(this, cid, peer_cid, transfer);
                    OpenPath::Done(Box::new(super::refused(
                        cid,
                        peer_cid,
                        request_id,
                        reason.to_string(),
                        refusal,
                    )))
                }
                UdpState::Idle { tx, rx } => OpenPath::Done(Box::new(start_session(
                    peer,
                    tx,
                    rx,
                    cid,
                    peer_cid,
                    uuid,
                    request_id,
                    to_client.clone(),
                    media_lane.clone(),
                    hold,
                    Vec::new(),
                ))),
                // Distinguished from "no UDP path": the channel exists, it is
                // just held by a concurrent open or a close still in flight.
                state @ (UdpState::Opening { .. } | UdpState::Lent { .. }) => {
                    peer.udp = state;
                    OpenPath::Done(Box::new(failed(
                        cid,
                        peer_cid,
                        request_id,
                        "a media open or teardown is already in progress with this peer; \
                         retry shortly"
                            .to_string(),
                    )))
                }
                // No UDP channel, however it came to be: the link is re-dialled with one, once
                // per call, and the call waits for it (redial.rs).
                UdpState::Unavailable => {
                    peer.udp = UdpState::Unavailable;
                    let (reason, refusal) =
                        super::redial::no_channel(this, cid, peer_cid, transfer);
                    OpenPath::Done(Box::new(super::refused(
                        cid,
                        peer_cid,
                        request_id,
                        reason.to_string(),
                        refusal,
                    )))
                }
            }
        }
    };

    let response = match path {
        OpenPath::Done(response) => *response,
        OpenPath::AwaitChannel {
            mut rxs,
            generation,
        } => {
            // Every offer is raced, and awaited through &mut so all of them stay
            // alive on timeout for a later open to retry. Consuming them here is
            // what used to kill media on this peer connection for ever after one
            // failed open; keeping only ONE of them is what made a simultaneous
            // connect fail every time.
            // Timed, on BOTH outcomes.
            //
            // Backlog #56 records that tuning `UDP_WAIT` would be "a guess
            // dressed as a fix", because no run had ever measured a SUCCESSFUL
            // negotiation -- the only tests that used UDP were the ones that
            // failed, so the evidence was equally consistent with "slow" and
            // with "never comes up on this link at all". Runs since have gone
            // green, so negotiation does succeed; what is still missing is how
            // long it takes when it does. Logging the elapsed time on success
            // is what turns the next green run into the measurement the
            // constant can be set from, instead of another guess.
            let started = web_time::Instant::now();
            let raced = rxs.len();
            let outcome = citadel_io::time::timeout(
                UDP_WAIT,
                media::first_live(&mut rxs, media::live_halves),
            )
            .await;
            let waited = started.elapsed();
            match &outcome {
                Ok(_) => info!(
                    target: "citadel",
                    "[UDP-NEGOTIATION] peer {peer_cid}: channel ready after {waited:?} (budget {UDP_WAIT:?}, {raced} offer(s) raced)"
                ),
                Err(_) => info!(
                    target: "citadel",
                    "[UDP-NEGOTIATION] peer {peer_cid}: NO channel within {waited:?} (budget {UDP_WAIT:?}, {raced} offer(s) raced)"
                ),
            }
            finish_first_open(
                this, cid, peer_cid, uuid, request_id, to_client, media_lane, rxs, outcome,
                generation,
            )
        }
        OpenPath::RebuildStale {
            session,
            generation,
        } => {
            let recovered = session.close().await;
            rebuild_after_stale(
                this, cid, peer_cid, uuid, request_id, to_client, media_lane, recovered, generation,
            )
        }
    };

    if matches!(response, InternalServiceResponse::MediaSessionOpened(_)) {
        // A call that opened spent no re-dial: the next one to find no channel may re-dial.
        this.peer_paths.redials().remove(&(cid, peer_cid));
    }
    Some(HandledRequestResult { response, uuid })
}
