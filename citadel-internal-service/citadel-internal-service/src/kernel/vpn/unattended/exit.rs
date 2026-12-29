//! The unattended exit: the file's exit, run by the session's [`Offering`] for the audience the
//! file names, and what the session's lanes say of it.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::{ExitEgress, ThisMachine};
use parking_lot::Mutex;
use std::sync::Arc;

use super::again::Halt;
use super::audience::{now_ms, stands_on_arrival, Who};
use crate::kernel::negotiation::ExitSays;
use crate::kernel::requests::device_identity_publish;
use crate::kernel::vpn::drive::tunnel_status;
use crate::kernel::vpn::offering::Offering;
use crate::kernel::vpn::startup::ExitRole;
use crate::kernel::CitadelWorkspaceService;

fn gone() -> Halt {
    Halt::NotNow("the session ended as it began".into())
}

/// Session `me`'s exit, started or not.
pub(super) fn offering_of<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
) -> Result<Offering, Halt> {
    let sessions = this.server_connection_map.read();
    let conn = sessions.get(&me).ok_or_else(gone)?;
    Ok(conn.vpn_offering.clone())
}

/// Says `exit`, or that none runs, on session `me`'s lanes.
fn say_exit<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    exit: Option<ExitSays>,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&me) {
        conn.hellos.set_exit(exit);
    }
}

/// The exit, served through `egress` until it ends; the reason is logged.
pub(super) fn serve_exit<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    (exit, egress): (&ExitRole, &dyn ExitEgress),
    (who, named): (Arc<Mutex<Who>>, Arc<tokio::sync::Notify>),
    offering: &Offering,
) -> Result<tokio::task::JoinHandle<()>, Halt> {
    let taps = {
        let sessions = this.server_connection_map.read();
        let conn = sessions.get(&me).ok_or_else(gone)?;
        conn.vpn_taps.clone()
    };
    let (audience, users, asks) = {
        let who = who.lock();
        (who.audience(), who.users(now_ms()), who.asks())
    };
    let offer = exit.offer(audience.clone());
    let runs = offering
        .host
        .start(exit, audience, egress, Box::new(ThisMachine))
        .map_err(Halt::Final)?;
    say_exit(this, me, Some(ExitSays { offer, users, asks }));
    let (this, offering) = (this.clone(), offering.clone());
    Ok(crate::rt::spawn(async move {
        let through = || tunnel_status(&this, me).and_then(|status| status.server);
        let stands = |peer| stands_on_arrival(&who, &named, peer);
        tokio::select! {
            ended = runs => match ended {
                Ok(ended) => {
                    log::error!(target: "citadel", "[VPN] unattended: the exit ended: {ended:?}")
                }
                Err(why) => {
                    log::error!(target: "citadel", "[VPN] unattended: the exit did not start: {why}")
                }
            },
            () = offering.admit_arrivals(&taps, through, stands) => {}
        }
        say_exit(&this, me, None);
    }))
}

/// What the running exit says now: whom it serves, and whom it asks the server about.
pub(super) fn say_audience<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    who: &Who,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&me) {
        if let Some(exit) = conn.hellos.says().exit.clone() {
            let (users, asks) = (who.users(now_ms()), who.asks());
            conn.hellos.set_exit(Some(ExitSays {
                users,
                asks,
                ..exit
            }));
        }
    }
}

/// Gives the server the account's identity key, whose fingerprint it advertises the exit with:
/// before the exit says its offer, which has the server make the list. Without it the exit still
/// serves the peers that name it.
pub(super) async fn publish_identity<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
) {
    let published = match this.account_key(me) {
        Ok(key) => device_identity_publish::publish_identity(this, me, &key).await,
        Err(why) => Err(why),
    };
    if let Err(why) = published {
        log::error!(target: "citadel", "[VPN] unattended: the server cannot advertise this exit: {why}");
    }
}
