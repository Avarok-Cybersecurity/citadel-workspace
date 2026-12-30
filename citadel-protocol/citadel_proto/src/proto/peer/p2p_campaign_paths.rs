//! The campaign once its coordination endpoint is registered (`p2p_campaign`): the hand-over to
//! a link manager, the transport the pair agrees, the first attempt, and the route's life after
//! it: its loss and the retries, its release, its warm standby and the move back to direct.

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::Instant;
use citadel_types::proto::UdpMode;
use netbeam::sync::RelativeNodeType;

use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_campaign::STABLE_ROUTE;
use crate::proto::peer::p2p_outcome::{PathAttemptOutcome, StageFailure};
use crate::proto::peer::p2p_path::P2pPath;
use crate::proto::peer::p2p_retry::{
    cut_route, wait_for_shared_fall_back, watch_server, Retry, RetryEnd, Schedule,
};
use crate::proto::peer::webrtc_path::restart::{self, Restarts};
use crate::proto::peer::webrtc_path::transports::{self, PathTransport};
use crate::proto::peer::webrtc_path::CarriedAs;
use crate::proto::peer::{p2p_rearm, p2p_release, p2p_return, p2p_standby_open};
use crate::proto::session::CitadelSession;

pub(super) use super::p2p_campaign_facts::Registered;

pub(super) async fn carry<R, T, P, N>(registered: Registered<'_, R, T, P, N>)
where
    R: Ratchet,
    T: PlatformOps,
    P: Fn(PathAttemptOutcome),
    N: Fn() -> u32,
{
    let Registered {
        app,
        #[cfg(not(target_family = "wasm"))]
        managed,
        peer_protocol_version,
        volunteer,
        cell,
        peer_cid,
        session_cid,
        transports,
        publish,
        next_attempt,
        outcomes,
        started,
        plan,
        weak_session,
        peer_connection_type,
        ticket,
        peer_nat_info,
        endpoint_ratchet,
        sync_instant,
        node_type,
        udp_mode,
        session_security_settings,
    } = registered;
    #[cfg(not(target_family = "wasm"))]
    let handed_over =
        crate::proto::link::p2p::start::hand_over(managed, &app, peer_protocol_version).await;
    // A browser node has no P2P manager: it takes part in the exchange as Legacy (WIRE-A), so
    // a native peer is never left waiting on the topic.
    #[cfg(target_family = "wasm")]
    let handed_over =
        crate::proto::link::p2p::agree::agree_mode(&app, false, peer_protocol_version).await;
    if handed_over {
        return;
    }
    volunteer.spawn(&app, &cell, peer_cid);
    let transport = transports::agree(&app, transports, peer_protocol_version).await;
    let Some(transport) = transport else {
        publish(outcomes.unmet(next_attempt(), StageFailure::Signalling, started.elapsed()));
        return;
    };
    if let PathTransport::WebRtc {
        files_on_relay: true,
        ..
    } = transport
    {
        cell.keep_files_on_relay();
    }
    if plan.is_server_only() {
        log::warn!(target: "citadel", "The P2P connection to {peer_cid} has no path to try (the NATs are incompatible and no TURN config was supplied, or the server's path policy allows none): staying server-relayed");
        let none = crate::proto::peer::p2p_outcome::AttemptReport::nothing_attached(vec![]);
        publish(outcomes.outcome(next_attempt(), started.elapsed(), none));
        return;
    }

    let plan = std::sync::Mutex::new(plan);
    // One hole punch on the plan as it stands, its route kept as `carried_as` says: `None`
    // once the session is gone, or for a standby when the plan has no relay to keep it on.
    let punch = |sync_instant: Instant, udp_mode: UdpMode, carried_as: CarriedAs| {
        let session = CitadelSession::upgrade_weak(&weak_session);
        let app = app.clone();
        let plan = super::p2p_plan_refresh::current_plan(&plan, session.as_ref(), peer_cid);
        let plan = match carried_as {
            CarriedAs::Route => Some(plan),
            CarriedAs::Standby => p2p_standby_open::standby_plan(&plan),
            CarriedAs::Return => p2p_return::return_plan(&plan),
        };
        let peer_nat_info = peer_nat_info.clone();
        let endpoint_ratchet = endpoint_ratchet.clone();
        async move {
            let (session, plan) = (session?, plan?);
            let punched = T::p2p_hole_punch(
                session,
                peer_connection_type,
                ticket,
                peer_nat_info,
                app,
                endpoint_ratchet,
                peer_cid,
                sync_instant,
                node_type,
                udp_mode,
                session_security_settings,
                plan,
                transport,
                carried_as,
            );
            Some(punched.await)
        }
    };
    let attempt = |sync_instant: Instant, udp_mode: UdpMode, coordinating_since: Instant| {
        let punched = punch(sync_instant, udp_mode, CarriedAs::Route);
        let (number, publish, outcomes) = (next_attempt(), &publish, &outcomes);
        async move {
            let coordination = coordinating_since.elapsed();
            let Some(report) = punched.await else {
                return false;
            };
            let attached = report.route.is_some();
            publish(outcomes.outcome(number, coordination, report));
            attached
        }
    };
    // Beside each direct route the pair keeps a relayed one warm, when both ends can.
    let standby = || async {
        if p2p_standby_open::exchanges(&transport, peer_protocol_version) {
            let has_relay = {
                let plan = plan
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                p2p_standby_open::standby_plan(&plan).is_some()
            };
            let wanted = p2p_standby_open::wants(cell.get(), has_relay);
            p2p_standby_open::agree_and_open(&app, peer_cid, wanted, || async {
                let punched = punch(Instant::now(), udp_mode, CarriedAs::Standby).await;
                punched.is_some_and(|report| report.route.is_some())
            })
            .await;
        }
        std::future::pending::<std::convert::Infallible>().await
    };
    // A pair whose direct route was replaced by its standby moves back once one works again.
    let leads = session_cid.is_some_and(|cid| super::pair_role::leads(cid, peer_cid));
    let back_to_direct = || async {
        let on_direct = cell.get() == P2pPath::Direct;
        if on_direct && p2p_standby_open::exchanges(&transport, peer_protocol_version) {
            let try_direct = || async {
                let punched = punch(Instant::now(), udp_mode, CarriedAs::Return).await;
                punched.is_some_and(|report| report.route.is_some())
            };
            let apply = |commit: bool| {
                CitadelSession::upgrade_weak(&weak_session).is_some_and(|session| {
                    crate::proto::peer::webrtc_path::datagrams::settle_return(
                        &session, peer_cid, commit,
                    )
                })
            };
            p2p_return::back_to_direct(&app, &cell, peer_cid, leads, try_direct, apply).await;
            return;
        }
        std::future::pending::<()>().await
    };

    let slot = cell.rearm();
    let retry = Retry {
        cell: &cell,
        app: &app,
        slot,
        udp_mode,
        peer_cid,
    };
    // For as long as the connection: a restart asked for as a route is lost still ends on both ends.
    let restarts = Restarts {
        app: &app,
        cell: &cell,
        peer_cid,
        offers: node_type == RelativeNodeType::Initiator,
        plan: || {
            let session = CitadelSession::upgrade_weak(&weak_session);
            super::p2p_plan_refresh::current_plan(&plan, session.as_ref(), peer_cid)
        },
        links: || restart::links_to(&weak_session, peer_cid),
        look_at_server: || restart::look_from(&weak_session),
    };
    let paths = async {
        let mut attached = attempt(sync_instant, udp_mode, started).await;
        let _ = !attached && retry.ask_again_if_overtaken(udp_mode);
        let mut schedule = Schedule::fresh(true);
        loop {
            if attached {
                let attached_at = Instant::now();
                let cut = || cut_route(&weak_session, peer_cid);
                let fell_back = citadel_io::tokio::select! {
                    fell_back = wait_for_shared_fall_back(&cell, &app, &cut) => fell_back,
                    never = p2p_release::release_when_due(&cell, &cut) => match never {},
                    never = standby() => match never {},
                    () = back_to_direct() => continue,
                };
                if !fell_back {
                    return;
                }
                if attached_at.elapsed() >= STABLE_ROUTE {
                    schedule = Schedule::fresh(true);
                }
                // Looked for again in vain: it has been waited for already.
                schedule.wait_first = !cell.move_slot().restart().fell_short();
                // Released: no retry on either side (the peer agrees to the smaller budget).
                if cell.release_slot().take() {
                    schedule.budget = 0;
                }
            } else {
                // Out of attempts: stay on the relay and wait to be re-armed.
                cell.stop_upgrading();
                if !p2p_rearm::park(&app, slot).await {
                    return;
                }
                log::info!(target: "citadel", "P2P campaign for peer {peer_cid} re-armed");
                schedule = Schedule::fresh(false);
            }
            match retry.run(&mut schedule, &attempt).await {
                RetryEnd::Attached => attached = true,
                RetryEnd::Exhausted => attached = false,
                RetryEnd::Unmet { failure, elapsed } => {
                    publish(outcomes.unmet(next_attempt(), failure, elapsed));
                    return;
                }
                RetryEnd::Ended => return,
            }
        }
    };
    citadel_io::tokio::select! {
        // What the peer said first is heard first: it looked again, then it went to a retry.
        biased;
        never = restarts.carry(&transport, peer_protocol_version) => match never {},
        () = paths => {}
        never = watch_server(&cell, || restart::look_from(&weak_session)) => match never {},
    }
}
