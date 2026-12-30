//! One PeerConnect, from either caller: the request handler (`connect.rs`), which a window
//! sends, and the supervisor's `PeerDialer`, which redials a lost peer with no window open.
//! A single path, so a supervised dial and a window's dial cannot differ in what they set up.

use super::failure_log::{log_connect_failure, log_failure};
use super::kept_link;
use super::peer_read::spawn_read_stream;
use crate::kernel::negotiation::{self, Lane};
use crate::kernel::peer_path::{adopt_restored_udp, HeldForward, PathWatch};
use crate::kernel::reconnect::carried::A_DIAL_WAITS;
use crate::kernel::requests::peer::turn::set_peer_turn;
use crate::kernel::session_route::SessionRoute;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceResponse, PeerConnectFailure, PeerConnectSuccess, PeerTurnConfig,
    SessionSecuritySettings, UdpMode,
};
use citadel_sdk::logging::{error, info};
use citadel_sdk::prefabs::ClientServerRemote;
use citadel_sdk::prelude::{connect_stage, ConnectStage};
use citadel_sdk::prelude::{
    PreSharedKey, ProtocolRemoteExt, ProtocolRemoteTargetExt, Ratchet, TrafficClass,
    VirtualTargetType,
};
use uuid::Uuid;

/// The lead of the failure for a peer that is already connected, which the supervisor
/// reads as success. Also the SDK's words for a link it holds, or the peer does: those are
/// answered by what this agent holds (`kept_link`).
pub(crate) const ALREADY_CONNECTED: &str = "Already connected to peer";

/// What a PeerConnect is made of.
#[derive(Clone)]
pub(crate) struct Dial {
    pub cid: u64,
    pub peer_cid: u64,
    pub udp_mode: UdpMode,
    pub session_security_settings: SessionSecuritySettings,
    pub peer_session_password: Option<PreSharedKey>,
    pub turn: Option<PeerTurnConfig>,
    /// What the connection is for: [`TrafficClass::Unreliable`] for a call, whose first path
    /// attempt then runs media's agreed order (relay-first), [`TrafficClass::Reliable`] otherwise.
    pub intent: TrafficClass,
    /// The window's request, or `None` for the supervisor's own dial.
    pub request_id: Option<Uuid>,
}

/// What a dial answered, and the forwarding of its path's changes, which the caller starts once
/// it has delivered the answer (`PathWatch::forward_after_success`).
pub(crate) struct Dialled {
    /// `PeerConnectSuccess` or `PeerConnectFailure`; the caller decides who hears it.
    pub response: InternalServiceResponse,
    /// `Some` with a success only. Started after the success is delivered, never dropped.
    pub path_changes: Option<HeldForward>,
}

pub(crate) async fn dial<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request: Dial,
) -> Dialled {
    let pair = (request.cid, request.peer_cid);
    let _turn = this.dial_turns.take(pair, A_DIAL_WAITS).await;
    let mut path_changes = None;
    let mut response = connect(this, request.clone(), &mut path_changes).await;
    if kept_link::refused_as_connected(&response) {
        response = kept_link::answer(this, request, &mut path_changes).await;
    }
    Dialled {
        response,
        path_changes,
    }
}

pub(super) async fn connect<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request: Dial,
    path_changes: &mut Option<HeldForward>,
) -> InternalServiceResponse {
    let Dial {
        cid,
        peer_cid,
        udp_mode,
        session_security_settings,
        peer_session_password,
        turn,
        intent,
        request_id,
    } = request;
    // A contact whose link the SDK is resuming is not dialled across the resume, nor one
    // whose carried link is still to be ended for a release; after a fixed wait it is dialled.
    // A dial that does meet a pending resume is answered "already connected" by the SDK, which
    // holds the link, and the resume goes on; if the resume then fails, the link's end is
    // reported and the supervisor dials again.
    {
        use crate::kernel::reconnect::{carried, carried_release};
        let until = crate::rt::time::Instant::now() + carried::A_DIAL_WAITS;
        let waited = carried::settled(this, cid, peer_cid, carried::A_DIAL_WAITS).await;
        carried_release::finished(this, cid, peer_cid, until).await;
        if waited == carried::Carried::Parked {
            info!(target: "citadel", "[PeerConnect] The link with {peer_cid} is still parked; dialling");
        }
    }
    let remote = this.remote();
    info!(target: "citadel", "[PeerConnect] Got remote, checking boundary conditions...");

    // Boundary check: sync internal state with SDK before connecting
    let peer_exists_in_internal = {
        let lock = this.server_connection_map.read();
        lock.get(&cid)
            .map(|conn| conn.peers.contains_key(&peer_cid))
            .unwrap_or(false)
    };

    if peer_exists_in_internal {
        info!(target: "citadel", "[PeerConnect] Peer {} exists in internal state, checking SDK...", peer_cid);

        // Query SDK to see if P2P connection actually exists
        let sdk_has_peer = match remote.sessions().await {
            Ok(sessions) => sessions
                .sessions
                .iter()
                .find(|s| s.cid == cid)
                .map(|s| s.connections.iter().any(|c| c.peer_cid == Some(peer_cid)))
                .unwrap_or(false),
            Err(e) => {
                // "Assuming no peer" reaches the else branch below, which drops
                // the peer's sink from `conn.peers` -- and requests/message.rs
                // finds the peer through exactly that map, so a transient
                // stream error made an established P2P channel unreachable for
                // sending while both sides still believed it was up.
                info!(
                    target: "citadel",
                    "[PeerConnect] Failed to query SDK sessions: {:?}; refusing rather than \
                     dropping the peer channel",
                    e
                );
                return InternalServiceResponse::PeerConnectFailure(PeerConnectFailure {
                    cid,
                    message: format!(
                        "Could not determine whether the channel to peer {} is still \
                             open: {:?}. Nothing was changed; try again.",
                        peer_cid, e
                    ),
                    request_id,
                });
            }
        };

        if sdk_has_peer {
            // Both internal and SDK have peer → Hard error
            info!(target: "citadel", "[PeerConnect] BOUNDARY: Already connected to peer {} (both internal and SDK have it)", peer_cid);
            return InternalServiceResponse::PeerConnectFailure(PeerConnectFailure {
                cid,
                message: format!("{ALREADY_CONNECTED} {peer_cid}"),
                request_id,
            });
        } else {
            // Internal has peer but SDK doesn't → Clear stale state
            info!(target: "citadel", "[PeerConnect] BOUNDARY: Clearing stale peer {} from session {} (SDK ratchet cleared)", peer_cid, cid);
            let mut lock = this.server_connection_map.write();
            if let Some(conn) = lock.get_mut(&cid) {
                conn.peers.remove(&peer_cid);
            }
            // Now proceed with fresh PeerConnect
        }
    }

    info!(target: "citadel", "[PeerConnect] Creating fresh ClientServerRemote for peer {}...", peer_cid);

    let client_to_server_remote = ClientServerRemote::new(
        VirtualTargetType::LocalGroupPeer {
            session_cid: cid,
            peer_cid,
        },
        remote.clone(),
        session_security_settings,
        None,
        None,
    );

    // find_target reads only the local peer list; the server's is the truth (pair_heal.rs).
    let windows = crate::kernel::membership::windows_of(this, cid);
    if let Err(message) = super::pair_heal::ensure_pair(remote, cid, peer_cid, windows).await {
        error!(target: "citadel", "[PeerConnect] {message}");
        let failure = PeerConnectFailure {
            cid,
            message,
            request_id,
        };
        return InternalServiceResponse::PeerConnectFailure(failure);
    }
    info!(target: "citadel", "[PeerConnect] Calling find_target({}, {})...", cid, peer_cid);
    match client_to_server_remote.find_target(cid, peer_cid).await {
        Ok(symmetric_identifier_handle_ref) => {
            info!(target: "citadel", "[PeerConnect] find_target succeeded, calling connect_to_peer_custom...");
            #[cfg(feature = "test-seams")]
            this.seams.before_dial_post(this, cid, peer_cid).await;

            // Before connecting: the peer's own PeerConnect / PeerConnectAccept supplies the
            // other half.
            super::answer::remember_window_relay(this, cid, turn.as_ref());
            if let Err(err) = set_peer_turn(this, cid, peer_cid, turn.as_ref()).await {
                let err_str = log_failure("[PeerConnect] set_peer_turn FAILED", err);
                return InternalServiceResponse::PeerConnectFailure(PeerConnectFailure {
                    cid,
                    message: err_str,
                    request_id,
                });
            }

            // No timeout of our own: the SDK delivers the channel as soon as it works over the
            // server relay (NAT traversal continues in the background), and bounds the wait for
            // the peer's answer itself. The 30s wrapper that stood here cut off connections that
            // were waiting on hole punching (PR #89 removed it alone; this supersedes that).
            match symmetric_identifier_handle_ref
                .connect_to_peer_for(
                    intent,
                    session_security_settings,
                    udp_mode,
                    peer_session_password,
                )
                .await
            {
                Ok(mut peer_connect_success) => {
                    info!(target: "citadel", "[PeerConnect] connect_to_peer_custom succeeded!");
                    // Taken before the channel is split and the struct is
                    // consumed. This is the only moment the UDP channel is
                    // offered; dropping it here would mean no call with this
                    // peer could ever use a datagram path.
                    let udp_rx = peer_connect_success.udp_channel_rx.take();
                    // Subscribed before the path is read, so no change falls between the
                    // report below and the notifications that follow it.
                    let cell = peer_connect_success.channel.p2p_path_cell();
                    let path_watch = PathWatch::new(&cell);
                    #[cfg(feature = "test-seams")]
                    let seam_path = path_watch.subscription();
                    this.peer_path_up(cid, peer_cid, cell);
                    let (path, upgrading) = path_watch.current();
                    let negotiated = peer_connect_success.channel.session_security_settings();
                    let peer_identity = crate::kernel::p2p_kex::mark(
                        peer_connect_success.channel.peer_kex_identity(),
                    );
                    let peer_device = crate::kernel::p2p_kex::link_device(
                        peer_connect_success.channel.peer_kex_identity(),
                    );
                    this.supervisors.set_path_control(
                        cid,
                        peer_cid,
                        peer_connect_success.channel.path_control(),
                    );
                    if let Some(restored) = peer_connect_success.channel.take_restored_udp() {
                        adopt_restored_udp(
                            this.server_connection_map.clone(),
                            cid,
                            peer_cid,
                            peer_connect_success.channel.connection_id(),
                            restored,
                        );
                    }
                    info!(target: "citadel", "[PeerConnect] peer {} connected over {:?} (upgrading: {})", peer_cid, path, upgrading);
                    let says = negotiation::session_says(&this.server_connection_map, cid);
                    #[cfg_attr(target_arch = "wasm32", allow(unused_mut))]
                    let mut hello = negotiation::open(
                        &mut peer_connect_success.channel,
                        &says,
                        Lane::Peer(peer_cid),
                    );
                    #[cfg(not(target_arch = "wasm32"))]
                    this.take_datagram_pair(&peer_connect_success.channel, &mut hello)
                        .await;
                    let (sink, stream) = peer_connect_success.channel.split();
                    let instance = sink.connection_id();
                    let mut path_route = None;
                    {
                        let mut map = this.server_connection_map.write();
                        if let Some(conn) = map.get_mut(&cid) {
                            path_route = Some(SessionRoute::new(
                                conn.subscribers.clone(),
                                this.tx_to_localhost_clients.clone(),
                            ));
                            conn.add_peer_connection(
                                peer_cid,
                                peer_device,
                                sink,
                                peer_connect_success.remote,
                                udp_rx,
                            );
                            conn.hellos.peer(peer_cid, hello);
                            connect_stage::reached(cid, peer_cid, ConnectStage::ChannelTaken);
                            info!(target: "citadel", "[PeerConnect] Added peer {} to cid {}'s peers. Total peers: {}", peer_cid, cid, conn.peers.len());
                        } else {
                            error!(target: "citadel", "[PeerConnect] CRITICAL: Cannot find session {} in server_connection_map to add peer {}", cid, peer_cid);
                        }
                    }

                    #[cfg(feature = "vpn")]
                    crate::kernel::negotiation_hear::hear(this, cid, peer_cid);
                    // Objects the account stored with this peer may wait for a re-key.
                    crate::kernel::revfs_seed::resume(this, cid);
                    let pair = (cid, peer_cid);
                    if let Some(route) = path_route.clone() {
                        spawn_read_stream(this, route, stream, pair, instance, request_id);
                    }
                    if let Some(route) = path_route {
                        let closed = this.end_when_path_closes(pair, instance);
                        *path_changes = Some(path_watch.forward_after_success(
                            pair,
                            instance,
                            route,
                            this.supervisors.clone(),
                            closed,
                        ));
                    }

                    #[cfg(feature = "test-seams")]
                    this.seams
                        .before_dial_answer(cid, peer_cid, seam_path)
                        .await;
                    InternalServiceResponse::PeerConnectSuccess(PeerConnectSuccess {
                        cid,
                        peer_cid,
                        path,
                        upgrading,
                        session_security_settings: negotiated,
                        peer_identity,
                        request_id,
                    })
                }
                Err(err) => {
                    let err_str = err.into_string();
                    log_connect_failure(request_id, &err_str);

                    InternalServiceResponse::PeerConnectFailure(PeerConnectFailure {
                        cid,
                        message: err_str,
                        request_id,
                    })
                }
            }
        }

        Err(err) => {
            let err_str = log_failure("[PeerConnect] find_target FAILED", err);
            InternalServiceResponse::PeerConnectFailure(PeerConnectFailure {
                cid,
                message: err_str,
                request_id,
            })
        }
    }
}
