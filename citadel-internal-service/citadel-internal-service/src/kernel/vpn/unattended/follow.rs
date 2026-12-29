//! The unattended account's loop: each peer's ask answered. Answers that wait for the workspace
//! server's word come back on their own channel.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    DisconnectNotification, InternalServiceRequest, InternalServiceResponse,
};
use citadel_sdk::prelude::{Ratchet, SessionSecuritySettings};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

use super::again::{ends, Halt};
use super::answer::{answer, asked};
use super::audience::{decide_later, Who};
use super::route::Route;
use crate::kernel::vpn::offering::Offering;
use crate::kernel::vpn::standings::Standings;

pub(super) async fn follow<T: IOInterface + Sync, R: Ratchet>(
    (me, settings): (u64, SessionSecuritySettings),
    route: &mut Route<T, R>,
    who: &mut Who,
    (standings, offering): (&Standings, &Offering),
) -> Halt {
    let (decided_tx, mut decided) = unbounded_channel();
    loop {
        tokio::select! {
            note = route.next() => {
                let Some(note) = note else {
                    return Halt::Final("the agent dropped the account's route".into());
                };
                if let Some(halt) = ends(&note, me) {
                    return halt;
                }
                let on = (standings, offering);
                if let Some(reply) = on_note(&note, (me, settings), who, on, &decided_tx) {
                    route.tell(reply).await;
                }
            }
            Some(reply) = decided.recv() => route.tell(reply).await,
        }
    }
}

/// The answer to `note` now, if it needs one now; a workspace audience's answers come later.
fn on_note(
    note: &InternalServiceResponse,
    (me, settings): (u64, SessionSecuritySettings),
    who: &mut Who,
    (standings, offering): (&Standings, &Offering),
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
            standings.left(*peer);
        }
        return None;
    }
    match who {
        Who::Named(accepted) => {
            let reply = answer(note, me, accepted, settings);
            if reply.is_some() {
                standings.offer_to(who.offered(), Default::default());
            }
            reply
        }
        Who::Workspace => {
            let (peer, what, _) = asked(note, me)?;
            let decided = decided.clone();
            decide_later(standings.clone(), what, (me, peer), settings, decided);
            None
        }
    }
}

#[cfg(test)]
#[path = "follow_tests.rs"]
mod tests;
