//! The unattended account's loop: each peer's ask answered, each server answer on the accounts a
//! workspace-audience exit named taken in, and the exit's clients and what its lanes say kept to
//! them (07 §7.10). Answers that wait for a verdict come back on their own channel.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    DisconnectNotification, InternalServiceRequest, InternalServiceResponse,
};
use citadel_sdk::prelude::{Ratchet, SessionSecuritySettings};
use parking_lot::Mutex;
use std::collections::BTreeSet;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tokio::sync::Notify;

use super::again::{ends, Halt};
use super::answer::{answer, asked};
use super::audience::{decide_later, now_ms, recheck, Who};
use super::exit::say_audience;
use super::route::Route;
use crate::kernel::vpn::offering::Offering;
use crate::kernel::CitadelWorkspaceService;

/// How often the served clients are checked against verdicts that may have gone stale.
const RECHECK_EVERY: Duration = Duration::from_secs(10);

/// How long after a session's removal the agent may take to say why.
const END_SAID_WITHIN: Duration = Duration::from_secs(5);

type Said = (BTreeSet<u64>, Option<Vec<u64>>);

pub(super) async fn follow<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    (me, settings): (u64, SessionSecuritySettings),
    route: &mut Route<T, R>,
    (who, named): (&Arc<Mutex<Who>>, &Notify),
    offering: &Offering,
) -> Halt {
    let restate_every = match &*who.lock() {
        Who::Workspace(held) => Some(held.checks().restate_every),
        Who::Named(_) => None,
    };
    let workspace = restate_every.is_some();
    let verdicts = this
        .server_connection_map
        .read()
        .get(&me)
        .map(|conn| conn.vpn_verdicts.subscribe());
    let Some(mut verdicts) = verdicts else {
        return how_it_ended(route, me).await;
    };
    let (decided_tx, mut decided) = unbounded_channel();
    let mut rechecks = tokio::time::interval(RECHECK_EVERY);
    let mut restates = tokio::time::interval(restate_every.unwrap_or(RECHECK_EVERY));
    let mut said: Said = said_now(who);
    loop {
        tokio::select! {
            note = route.next() => {
                let Some(note) = note else {
                    return Halt::Final("the agent dropped the account's route".into());
                };
                if let Some(halt) = ends(&note, me) {
                    return halt;
                }
                let reply = on_note(&note, (me, settings), who, offering, &decided_tx);
                if let Some(reply) = reply {
                    route.tell(reply).await;
                }
            }
            Some(reply) = decided.recv() => route.tell(reply).await,
            // An arrived peer was named: said below, at once.
            () = named.notified() => {}
            changed = verdicts.changed(), if workspace => {
                if changed.is_err() {
                    return how_it_ended(route, me).await;
                }
                let heard = verdicts.borrow_and_update().clone();
                if let (Some(heard), Who::Workspace(held)) = (heard, &mut *who.lock()) {
                    held.heard(&heard, now_ms());
                }
                recheck(who, offering).await;
            }
            _ = rechecks.tick(), if workspace => recheck(who, offering).await,
            _ = restates.tick(), if workspace => restate(this, me, &said),
        }
        said = say_if_changed(this, me, who, said);
    }
}

/// Why session `me`, removed already, ended: the agent says so right after it removes one.
async fn how_it_ended<T: IOInterface + Sync, R: Ratchet>(route: &mut Route<T, R>, me: u64) -> Halt {
    let said = async {
        while let Some(note) = route.next().await {
            if let Some(halt) = ends(&note, me) {
                return Some(halt);
            }
        }
        None
    };
    let said = tokio::time::timeout(END_SAID_WITHIN, said).await;
    said.ok()
        .flatten()
        .unwrap_or_else(|| Halt::Final("the session ended".into()))
}

/// The answer to `note` now, if it needs one now; a workspace audience's answers come later.
fn on_note(
    note: &InternalServiceResponse,
    (me, settings): (u64, SessionSecuritySettings),
    who: &Arc<Mutex<Who>>,
    offering: &Offering,
    decided: &UnboundedSender<InternalServiceRequest>,
) -> Option<InternalServiceRequest> {
    if let InternalServiceResponse::DisconnectNotification(DisconnectNotification {
        cid,
        peer_cid: Some(peer),
        ..
    }) = note
    {
        if *cid == me {
            offering.left(*peer);
            if let Who::Workspace(held) = &mut *who.lock() {
                held.forget(*peer);
            }
        }
        return None;
    }
    let mut guard = who.lock();
    match &mut *guard {
        Who::Named(accepted) => answer(note, me, accepted, settings),
        Who::Workspace(held) => {
            let (peer, what, _) = asked(note, me)?;
            let _new = held.ask(peer, now_ms());
            drop(guard);
            decide_later(who.clone(), what, (me, peer), settings, decided.clone());
            None
        }
    }
}

/// Names the accounts to the workspace server again, though unchanged: it answers each time.
fn restate<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    (_, asks): &Said,
) {
    if asks.as_ref().is_some_and(|asks| !asks.is_empty()) {
        if let Some(conn) = this.server_connection_map.write().get_mut(&me) {
            conn.hellos.restate_to_server();
        }
    }
}

/// Whom the exit serves and asks about now, read under one lock.
fn said_now(who: &Mutex<Who>) -> Said {
    let who = who.lock();
    (who.users(now_ms()), who.asks())
}

/// Says the exit's users and asks again when they changed.
fn say_if_changed<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    who: &Mutex<Who>,
    said: Said,
) -> Said {
    let now = said_now(who);
    if now != said {
        say_audience(this, me, &who.lock());
    }
    now
}

#[cfg(test)]
#[path = "follow_tests.rs"]
mod tests;
