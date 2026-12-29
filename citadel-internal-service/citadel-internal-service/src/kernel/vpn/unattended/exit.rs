//! The unattended exit: the file's exit, run by the session's [`Offering`] for the audience the
//! file names, and what the session's lanes say of it.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::Audience;
use citadel_sdk::vpn::{ExitEgress, ThisMachine};

use super::again::Halt;
use crate::kernel::requests::device_identity_publish;
use crate::kernel::vpn::offering::Offering;
use crate::kernel::vpn::serve::{serve, On, Over};
use crate::kernel::vpn::standings::Standings;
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

/// The exit, offered to `audience` and served through `egress` until it ends; the reason is
/// logged.
pub(super) fn serve_exit<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    (exit, egress): (&ExitRole, &dyn ExitEgress),
    audience: Audience,
) -> Result<tokio::task::JoinHandle<()>, Halt> {
    let on = On {
        egress,
        own: Box::new(ThisMachine),
        audience,
        rooms: Vec::new(),
    };
    let runs = serve(this, me, exit, on).map_err(Halt::Final)?;
    Ok(crate::rt::spawn(async move {
        match runs.await {
            Over::Exit(Ok(ended)) => {
                log::error!(target: "citadel", "[VPN] unattended: the exit ended: {ended:?}")
            }
            Over::Exit(Err(why)) => {
                log::error!(target: "citadel", "[VPN] unattended: the exit did not start: {why}")
            }
            Over::Session => {}
        }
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
