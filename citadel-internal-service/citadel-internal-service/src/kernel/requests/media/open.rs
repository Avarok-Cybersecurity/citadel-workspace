//! MediaOpen: the only media handler that can wait, and therefore the only one
//! that must survive races with MediaClose, with concurrent opens, and with the
//! peer re-handshaking. The discipline: decide everything possible under one
//! lock; when a wait is unavoidable, capture `media_generation` first and
//! refuse to commit if it moved.

use super::commit::{no_channel, rebuild_after_stale, start_session};
use super::first_open::{race_and_finish, Waiting};
use super::ownership::{self, OnOpen};
use super::{failed, opened};
use crate::kernel::media::{self, Binding, OfConnection, Offers, PeerMediaSession, UdpState};
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::logging::info;
use citadel_sdk::prelude::{Ratchet, UdpChannel};
use uuid::Uuid;

/// What the first locked inspection decided. Only the paths that must await
/// leave the lock; both re-validate the generation before committing.
enum OpenPath<R: Ratchet> {
    // Boxed: a response can be hundreds of bytes and would otherwise size the
    // whole enum (clippy::large_enum_variant).
    Done(Box<InternalServiceResponse>),
    AwaitChannel {
        /// Every outstanding offer; the open races those of `connection`
        /// (media/tagged_offer.rs).
        offers: Offers<UdpChannel<R>>,
        generation: u64,
        /// The connection the peer was reached by when the open began.
        connection: OfConnection,
    },
    RebuildStale {
        session: Box<PeerMediaSession<R>>,
        generation: u64,
        /// The window the session is taken from, told once the lock is released.
        moved_from: Option<Uuid>,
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
        take_over,
        call_id,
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

    let holder = super::moved::Holder::read(this, cid, peer_cid);
    info!(target: "citadel", "[Media] open cid={cid} peer_cid={peer_cid} window={uuid} take_over={take_over} call={call_id:?}");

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

        let connection = peer.instance;
        if let Some(session) = peer.media.as_ref() {
            let held = holder.held(session, connection);
            match ownership::on_open(Some(held), uuid, take_over) {
                OnOpen::Confirm => {
                    info!(target: "citadel", "[Media] session already open cid={cid} peer_cid={peer_cid}");
                    let binding = session.binding();
                    OpenPath::Done(Box::new(opened(cid, peer_cid, request_id, binding)))
                }
                OnOpen::Refuse => {
                    info!(target: "citadel", "[Media] open refused: window {} holds the session cid={cid} peer_cid={peer_cid}", held.owner);
                    OpenPath::Done(Box::new(super::owned_elsewhere(cid, peer_cid, request_id)))
                }
                decision => {
                    info!(target: "citadel", "[Media] rebuilding session ({decision:?}) cid={cid} peer_cid={peer_cid}");
                    peer.media_generation += 1;
                    let generation = peer.media_generation;
                    let session = peer.media.take().expect("checked Some above");
                    let moved_from = match decision {
                        OnOpen::Move { from } => Some(from),
                        _ => None,
                    };
                    OpenPath::RebuildStale {
                        session,
                        generation,
                        moved_from,
                    }
                }
            }
        } else {
            match std::mem::replace(&mut peer.udp, UdpState::opening()) {
                UdpState::Pending(mut offers) => {
                    // A channel the SDK restores while this open waits joins its race: it is
                    // this connection's (`Connection::offer_restored_udp` refuses another's).
                    let (late, late_rx) = media::LateOffer::armed();
                    offers.push(connection, late_rx);
                    peer.udp = UdpState::Opening {
                        late,
                        arrived: Offers::default(),
                    };
                    // Claimed before the await so a close arriving from a stale
                    // connection can tell whose open it would be cancelling.
                    peer.media_pending_owner = Some(uuid);
                    OpenPath::AwaitChannel {
                        offers,
                        generation: peer.media_generation,
                        connection,
                    }
                }
                // Reopen on parked halves: nothing to wait for, so the whole
                // open commits under this one lock and cannot race a close.
                // Parked halves whose channel ended while no call used them (its route was left),
                // or that are of a connection the peer is no longer reached by, carry nothing:
                // as a link with no channel, below.
                UdpState::Idle {
                    tx,
                    rx: _unusable,
                    connection: parked,
                } if media::ended(&tx) || !media::belongs(parked, connection) => {
                    peer.udp = UdpState::Unavailable;
                    OpenPath::Done(Box::new(no_channel(
                        this, cid, peer_cid, transfer, request_id,
                    )))
                }
                UdpState::Idle { tx, rx, .. } => OpenPath::Done(Box::new(start_session(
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
                    Offers::default(),
                    Binding {
                        connection,
                        generation: peer.media_generation,
                    },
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
                    OpenPath::Done(Box::new(no_channel(
                        this, cid, peer_cid, transfer, request_id,
                    )))
                }
            }
        }
    };

    let response = match path {
        OpenPath::Done(response) => *response,
        OpenPath::AwaitChannel {
            offers,
            generation,
            connection,
        } => {
            let waiting = Waiting {
                offers,
                generation,
                connection,
            };
            race_and_finish(
                this, cid, peer_cid, uuid, request_id, to_client, media_lane, waiting,
            )
            .await
        }
        OpenPath::RebuildStale {
            session,
            generation,
            moved_from,
        } => {
            if let Some(from) = moved_from {
                super::moved::tell_moved(this, from, cid, peer_cid, session.binding());
            }
            let was_on = session.binding().connection;
            let recovered = session.close().await;
            rebuild_after_stale(
                this, cid, peer_cid, uuid, request_id, to_client, media_lane, recovered,
                generation, was_on,
            )
        }
    };

    if matches!(response, InternalServiceResponse::MediaSessionOpened(_)) {
        // A call that opened spent no re-dial: the next one to find no channel may re-dial.
        this.peer_paths.redials().remove(&(cid, peer_cid));
    }
    Some(HandledRequestResult { response, uuid })
}
