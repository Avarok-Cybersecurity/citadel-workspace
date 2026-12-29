//! The unattended exit: the file's exit, run by the session's [`Offering`] for the audience the
//! file names, and what the session's lanes say of it.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::Audience;
use citadel_sdk::vpn::{ExitEgress, ThisMachine};

use super::again::Halt;
use crate::kernel::negotiation::ExitSays;
use crate::kernel::requests::device_identity_publish;
use crate::kernel::vpn::drive::tunnel_status;
use crate::kernel::vpn::offering::Offering;
use crate::kernel::vpn::standings::{ask_anew, keep, Standings};
use crate::kernel::vpn::startup::ExitRole;
use crate::kernel::CitadelWorkspaceService;

fn gone() -> Halt {
    Halt::NotNow("the session ended as it began".into())
}

/// Session `me`'s exit, started or not, and how each peer stands with it.
pub(super) fn offering_of<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
) -> Result<(Standings, Offering), Halt> {
    let sessions = this.server_connection_map.read();
    let conn = sessions.get(&me).ok_or_else(gone)?;
    Ok((conn.vpn_standings.clone(), conn.vpn_offering.clone()))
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

/// The exit, offered to `audience` and served through `egress` until it ends; the reason is
/// logged.
pub(super) fn serve_exit<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    (exit, egress): (&ExitRole, &dyn ExitEgress),
    audience: Audience,
    (standings, offering): (&Standings, &Offering),
) -> Result<tokio::task::JoinHandle<()>, Halt> {
    let taps = {
        let sessions = this.server_connection_map.read();
        let conn = sessions.get(&me).ok_or_else(gone)?;
        conn.vpn_taps.clone()
    };
    let offer = exit.offer(audience.clone());
    let runs = offering
        .host
        .start(exit, audience, egress, Box::new(ThisMachine))
        .map_err(Halt::Final)?;
    let says = ExitSays {
        offer,
        users: standings.users(),
        rooms: Vec::new(),
    };
    say_exit(this, me, Some(says));
    let _asked = ask_anew(this, me);
    let (this, offering) = (this.clone(), offering.clone());
    let standings = standings.clone();
    Ok(crate::rt::spawn(async move {
        let through = || tunnel_status(&this, me).and_then(|status| status.server);
        let stands = |peer| standings.on_arrival(peer);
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
            () = keep(&this, me, &standings, &offering) => {}
        }
        say_exit(&this, me, None);
    }))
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
