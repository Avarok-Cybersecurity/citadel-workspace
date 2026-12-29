//! Keeps a proven WebRTC route: probes it, follows where ICE takes it, starts ICE again when it
//! is asked to ([`restart`](super::restart)), and lets it go when it stops delivering.

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::{sleep, Instant};
use citadel_io::tokio::sync::mpsc;

use super::end::WebRtcEnd;
use super::prover::{tick, ProbedRoute};
use super::restart_link::RestartLink;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::direct_probe::{DirectProbe, ProbeStep};
use crate::proto::peer::direct_probe_link::{can_restart, forget, send_probe};
use crate::proto::session::CitadelSession;
use crate::proto::state_container::live_standby::StandbyTook;

/// Watches a proven route until it ends or stops delivering, then lets it go: a standby is
/// forgotten, a current route is replaced by its standby or falls back to the relay.
pub(super) async fn keep_carrying<R: Ratchet, T: PlatformOps, E: WebRtcEnd>(
    session: CitadelSession<R, T>,
    mut probe: DirectProbe,
    mut route: ProbedRoute<E>,
    started: Instant,
) {
    let policy = session.direct_path;
    let (steps, mut restarts) = mpsc::unbounded_channel();
    let restart = RestartLink {
        peer_certificate: route.proof.certificates.remote,
        relay_only: route.watch.relay_only,
        steps,
    };
    let cell = can_restart(
        &mut inner_mut_state!(session.state_container),
        route.peer_cid,
        route.route_id,
        restart,
    );
    let look_again = || {
        if let Some(cell) = &cell {
            cell.move_slot().restart().ask();
        }
    };
    let mut times = super::volunteer_leg::ProbeTimes::default();
    loop {
        let step = citadel_io::tokio::select! {
            Some(nonce) = route.answers.recv() => {
                if let Some(rtt) = times.answered(nonce, Instant::now()) {
                    super::volunteer_leg::observe_rtt(&session, route.peer_cid, route.route_id, rtt);
                }
                probe.on_answer(nonce, started.elapsed())
            }
            _ = &mut route.ended => break,
            Some(step) = restarts.recv() => {
                route.watch.serve(step, probe.is_silent()).await;
                probe.restarted();
                ProbeStep::Wait
            }
            _ = route.watch.end.uprooted() => {
                log::info!(target: "citadel", "[WebRTC P2P] this device's network changed under its path to {}", route.peer_cid);
                look_again();
                ProbeStep::Wait
            }
            _ = sleep(tick(policy)) => {
                // Only the route carrying the messages answers for their acks.
                let state = inner_state!(session.state_container);
                let oldest = state
                    .carries(route.peer_cid, route.route_id)
                    .then(|| state.journal_for(route.peer_cid))
                    .flatten()
                    .and_then(|journal| journal.lock().oldest_wait(Instant::now()));
                probe.on_tick(started.elapsed(), oldest)
            }
        };
        match step {
            ProbeStep::Probe(nonce) => {
                if !send_probe(
                    &inner_state!(session.state_container),
                    route.peer_cid,
                    route.route_id,
                    nonce,
                ) {
                    break;
                }
                times.sent(nonce, Instant::now());
                if probe.is_silent() {
                    look_again();
                }
                match route.watch.moved(policy.probe_interval).await {
                    Ok(None) => {}
                    Ok(Some((on, relay))) => inner_mut_state!(session.state_container)
                        .route_moved_under(route.peer_cid, route.route_id, on, relay),
                    Err(err) => {
                        log::warn!(target: "citadel", "[WebRTC P2P] leaving the data channel to {}: {err}", route.peer_cid);
                        let_go(&session, &route);
                        break;
                    }
                }
            }
            ProbeStep::Demote(reason) => {
                log::warn!(target: "citadel", "[WebRTC P2P] the data channel to {} stopped delivering ({reason:?}); letting it go", route.peer_cid);
                let_go(&session, &route);
                break;
            }
            ProbeStep::Wait | ProbeStep::Promote | ProbeStep::Abandon => {}
        }
    }
    forget(
        &mut inner_mut_state!(session.state_container),
        route.peer_cid,
        route.route_id,
    );
}

/// Takes the connection off `route`: onto its standby, or back to the server relay.
fn let_go<R: Ratchet, T: PlatformOps, E: WebRtcEnd>(
    session: &CitadelSession<R, T>,
    route: &ProbedRoute<E>,
) {
    let mut state = inner_mut_state!(session.state_container);
    let took = state.standby_took_loss(route.peer_cid, route.route_id);
    if matches!(took, StandbyTook::Nothing) {
        let _ = state.fall_back_to_server_relay(route.peer_cid, route.route_id);
    } else {
        drop(state);
        let _ = super::datagrams::after_standby(session, route.peer_cid, took);
    }
}
