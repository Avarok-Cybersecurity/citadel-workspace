//! Wires an opened path to the session as a candidate, and hands it to the [`prover`](super::prover).

use std::net::SocketAddr;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::{mpsc, oneshot};
use citadel_types::proto::SessionSecuritySettings;

use super::end::{OpenedPath, WebRtcEnd};
use super::proof::{PeerProof, RouteProof};
use super::prover::{promote_when_proven, CarriedAs, ProbedRoute};
use super::route_watch::RouteWatch;
use crate::proto::link::p2p::stream_end::{carry_stream, CarriedStream};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::safe_split_stream;
use crate::proto::outbound_budget::MAX_QUEUED_OUTBOUND_BYTES;
use crate::proto::outbound_sender::budgeted_primary_channel;
use crate::proto::packet::HeaderObfuscator;
use crate::proto::peer::direct_probe_link::DirectProbeLink;
use crate::proto::peer::p2p_conn_handler::{next_route_id, DirectP2PRemote, P2PInboundHandle};
use crate::proto::peer::p2p_outcome::StageFailure;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::live_standby::StandbyDatagrams;
use crate::proto::traffic::meter::{RouteMeter, StreamMeter};

/// The address reported for a WebRTC path, whose real ones ICE owns and may change.
pub(super) const NO_ADDR: SocketAddr =
    SocketAddr::new(std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED), 0);

pub(super) struct CandidateFacts {
    pub(super) peer_cid: u64,
    pub(super) ticket: Ticket,
    /// This end answered the offer.
    pub(super) from_listener: bool,
    pub(super) security: SessionSecuritySettings,
    pub(super) peer_proof: PeerProof,
    pub(super) carried_as: CarriedAs,
}

/// Starts carrying `opened` as a candidate and makes it the connection's route once it is proven;
/// until then, and if it never is, traffic stays on the relay. Its datagrams join the UDP
/// subsystem after that.
pub(super) async fn carry_candidate<R, T, E>(
    session: CitadelSession<R, T>,
    opened: OpenedPath<E>,
    facts: CandidateFacts,
) -> Result<(), StageFailure>
where
    R: Ratchet,
    T: PlatformOps,
    E: WebRtcEnd,
{
    let OpenedPath {
        end,
        relay_only,
        stream,
        datagrams,
        route,
        relay,
        certificates,
    } = opened;
    let CandidateFacts {
        peer_cid,
        ticket,
        from_listener,
        security,
        peer_proof,
        carried_as,
    } = facts;
    let session_cid = session.session_cid.get().ok_or(StageFailure::SessionGone)?;
    let (sink, source) = safe_split_stream(stream);
    let (primary_tx, primary_rx) = budgeted_primary_channel(MAX_QUEUED_OUTBOUND_BYTES, None);
    let route_id = next_route_id();
    // Dropping the remote (an abandoned candidate, or a demoted route) stops the stream's task.
    let (stopper_tx, stopper) = oneshot::channel();
    let remote = DirectP2PRemote {
        stopper: Some(stopper_tx),
        p2p_primary_stream: primary_tx.clone(),
        from_listener,
        route_id,
        revival: None,
        webrtc: true,
        relay,
    };
    let proof = RouteProof {
        peer: peer_proof,
        certificates,
    };
    let (answers_tx, answers) = mpsc::unbounded_channel();

    let (connection_id, connection_bytes) = {
        let mut state = inner_mut_state!(session.state_container);
        let vconn = state
            .active_virtual_connections
            .get_mut(&peer_cid)
            .ok_or(StageFailure::SessionGone)?;
        let connection_id = vconn.p2p_connection_id;
        let endpoint = vconn
            .endpoint_container
            .as_mut()
            .ok_or(StageFailure::SessionGone)?;
        endpoint.direct_probe.push(DirectProbeLink {
            route_id,
            stream: primary_tx.clone(),
            answers: answers_tx,
            security_level: security.security_level,
            proof,
            restart: None,
        });
        (connection_id, endpoint.p2p_path.byte_counters().clone())
    };

    let header_obfuscator =
        HeaderObfuscator::new(from_listener, security.header_obfuscator_settings);
    let inbound = P2PInboundHandle::new(
        NO_ADDR,
        NO_ADDR.port(),
        session.session_cid.clone(),
        session.kernel_tx.clone(),
        primary_tx,
        peer_cid,
        connection_id,
    );
    let counted = RouteMeter::new(connection_bytes, session.session_manager.traffic(), route);
    let meter = StreamMeter::Route(counted.clone());
    let writing = CitadelSession::<R, T>::outbound_stream(
        primary_rx,
        sink,
        header_obfuscator.clone(),
        meter.clone(),
    );
    let (ended_tx, ended) = oneshot::channel::<()>();
    carry_stream(CarriedStream {
        session: session.clone(),
        peer_cid,
        route_id,
        connection_id,
        writer: async move {
            // Dropped with the stream's task, however that ends.
            let _ended = ended_tx;
            writing.await
        },
        reader: CitadelSession::execute_inbound_stream(
            source,
            session.clone(),
            Some(inbound),
            header_obfuscator,
            meter,
            None,
        ),
        stopper,
    });

    let probed = ProbedRoute {
        peer_cid,
        session_cid,
        route_id,
        proof,
        answers,
        ended,
        watch: RouteWatch {
            end,
            relay_only,
            meter: counted,
            on: route,
        },
    };
    promote_when_proven(&session, remote, probed, carried_as).await?;

    let Some(datagrams) = datagrams else {
        return Ok(());
    };
    let datagrams = super::volunteer_leg::framed_for_pair(&session, peer_cid, route_id, datagrams);
    match carried_as {
        CarriedAs::Route => {
            super::datagrams::load(session, session_cid, peer_cid, route_id, datagrams, ticket);
        }
        // The connection's datagram channel is its route's: a standby's waits for its promotion.
        CarriedAs::Standby => {
            let parked = StandbyDatagrams::new(route_id, datagrams, ticket);
            inner_mut_state!(session.state_container).park_standby_datagrams(peer_cid, parked);
        }
        // A held candidate's channel waits for the pair to move onto it.
        CarriedAs::Return => {
            let parked = StandbyDatagrams::new(route_id, datagrams, ticket);
            inner_mut_state!(session.state_container).park_return_datagrams(peer_cid, parked);
        }
    }
    Ok(())
}
