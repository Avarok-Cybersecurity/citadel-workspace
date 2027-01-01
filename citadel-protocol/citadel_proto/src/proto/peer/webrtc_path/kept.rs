//! Keeps a proven WebRTC route: probes it, follows where ICE takes it, starts ICE again when it
//! is asked to ([`restart`](super::restart)), and lets it go when it stops delivering.

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::{sleep, Instant};
use citadel_io::tokio::sync::mpsc;
use citadel_types::proto::SmoothedRtt;

use super::end::WebRtcEnd;
use super::prover::{tick, ProbedRoute};
use super::restart_ask::{Behind, Why};
use super::restart_link::RestartLink;
use crate::proto::link::server_look::look_at_server;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::direct_probe::{DirectProbe, ProbeStep};
use crate::proto::peer::direct_probe_link::{can_restart, forget, send_probe};
use crate::proto::peer::route_hearing::{doubted_answer_within, Hearing};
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
    let look_again = |why| {
        let asked = cell
            .as_ref()
            .is_some_and(|cell| cell.move_slot().restart().ask(why));
        if asked {
            log::info!(target: "citadel", "[WebRTC P2P] looking for {} again: {why:?}", route.peer_cid);
        }
    };
    let mut doubts = session.session_manager.local_rebinder().doubts();
    let mut hearing = Hearing::default();
    let mut times = super::volunteer_leg::ProbeTimes::default();
    let mut rtt = SmoothedRtt::default();
    // It is the connection's route, as of the last look.
    let mut carries = false;
    loop {
        let patience = doubted_answer_within(rtt.get());
        let step = citadel_io::tokio::select! {
            // A change of the network is read before a step that answers it is taken.
            biased;
            _ = route.watch.end.uprooted() => {
                look_again(Why::NetworkChanged);
                ProbeStep::Wait
            }
            Some(step) = restarts.recv() => {
                if let (Some(cell), true) = (&cell, step.starts_again()) {
                    cell.move_slot().restart().answered();
                }
                let now = started.elapsed();
                let silent = hearing.hushed(now) || probe.unanswered(now, policy.probe_interval);
                route.watch.serve(step, silent).await;
                probe.restarted();
                ProbeStep::Wait
            }
            Some(nonce) = route.answers.recv() => {
                if let Some(took) = times.answered(nonce, Instant::now()) {
                    let _ = rtt.observe(took);
                    super::volunteer_leg::observe_rtt(&session, route.peer_cid, route.route_id, took);
                }
                if let (Some(cell), true) = (&cell, carries && probe.awaits(nonce)) {
                    cell.move_slot().restart().proved();
                }
                probe.on_answer(nonce, started.elapsed())
            }
            _ = &mut route.ended => break,
            Ok(()) = doubts.changed() => {
                probe.doubt(started.elapsed(), patience);
                ProbeStep::Wait
            }
            _ = sleep(hearing.look_every(started.elapsed(), tick(policy))) => {
                let now = started.elapsed();
                // Only the route carrying the messages answers for their acks, and has a call on it.
                let state = inner_state!(session.state_container);
                let carried = std::mem::replace(
                    &mut carries,
                    state.carries(route.peer_cid, route.route_id),
                );
                let oldest = carries
                    .then(|| state.journal_for(route.peer_cid))
                    .flatten()
                    .and_then(|journal| journal.lock().oldest_wait(Instant::now()));
                drop(state);
                if let (Some(cell), true) = (&cell, carries) {
                    if !carried {
                        cell.move_slot().restart().taken_over();
                    }
                    hearing.heard(cell.datagram_arrivals(), now);
                }
                probe.probe_every(hearing.probe_every(now, policy.probe_interval));
                if hearing.hushed(now) {
                    probe.doubt(now, patience);
                }
                if probe.unanswered(now, patience) {
                    look_at_server(&session);
                }
                // A silent standby starts again with the route, or lapses.
                if carries && probe.is_silent(now, patience) {
                    look_again(Why::Silent);
                    if let Some(cell) = cell.as_ref().filter(|_| session.link.reach.is_up()) {
                        let behind = match cell.standby_slot().route() {
                            Some(_) => Behind::Standby,
                            None => Behind::Nothing,
                        };
                        if cell.move_slot().restart().unheard(patience, behind) {
                            log::info!(target: "citadel", "[WebRTC P2P] {} is not heard over the data channel since it was looked for again; letting it go for a new one", route.peer_cid);
                            // The next route is opened at once: it brings the call's channel with it.
                            if cell.release_slot().is_held() {
                                cell.rearm().request_udp();
                            }
                            let_go(&session, &route);
                            break;
                        }
                    }
                }
                // The relay behind the server is what a silent route is let go for, and what the
                // peer is found again over.
                if !session.link.reach.is_up() {
                    probe.hold(now);
                }
                probe.on_tick(now, oldest)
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
                match route.watch.moved(policy.probe_interval).await {
                    Ok(None) => {}
                    Ok(Some((on, relay))) => {
                        if let Some(cell) = &cell {
                            cell.move_slot().restart().found();
                        }
                        inner_mut_state!(session.state_container).route_moved_under(
                            route.peer_cid,
                            route.route_id,
                            on,
                            relay,
                        );
                    }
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
