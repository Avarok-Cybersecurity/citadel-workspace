//! An account's exit while it runs, whoever started it: offered on the session's lanes, its peers
//! admitted and held to the workspace server's words (docs/plans/vpn/07-exit.md §7.10, §7.12).

use std::future::Future;
use std::io;

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::Audience;
use citadel_sdk::vpn::exit_config::ExitRole;
use citadel_sdk::vpn::{ConnectionFiles, Ended, ExitEgress, MachineNetworks};

use super::drive::tunnel_status;
use super::meet::want;
use super::records_folder::records_folder;
use super::served_again;
use super::standings::{ask_anew, keep};
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::negotiation::ExitSays;
use crate::kernel::CitadelWorkspaceService;

/// Why an exit that ran is over.
pub(crate) enum Over {
    Exit(io::Result<Ended>),
    /// The session it was offered on is gone.
    Session,
}

/// What an exit is started with, besides its role.
pub(crate) struct On<'a> {
    pub(crate) egress: &'a dyn ExitEgress,
    pub(crate) own: Box<dyn MachineNetworks>,
    pub(crate) audience: Audience,
    /// The rooms it is offered to, by their ids.
    pub(crate) rooms: Vec<String>,
}

/// Says `exit`, or that none runs, on session `me`'s lanes.
pub(crate) fn say_exit<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    exit: Option<ExitSays>,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&me) {
        conn.hellos.set_exit(exit);
    }
}

/// Starts session `me`'s exit as `role` says and offers it to whom its standings name. It runs
/// while what this returns is polled; `Err`: nothing was offered. Whoever drops it before it is
/// over says that no exit runs.
pub(crate) fn serve<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    role: &ExitRole,
    on: On<'_>,
) -> Result<impl Future<Output = Over> + Send + 'static, String> {
    let (taps, standings, offering) = {
        let sessions = this.server_connection_map.read();
        let conn = sessions.get(&me).ok_or("the session ended as it began")?;
        (
            conn.vpn_taps.clone(),
            conn.vpn_standings.clone(),
            conn.vpn_offering.clone(),
        )
    };
    let folder = records_folder(this.remote().account_manager().get_backend_type(), me);
    let files = Box::new(ConnectionFiles::in_folder(folder));
    let runs = offering
        .host
        .start(role, on.audience, on.egress, on.own, files)?;
    if let Some(conn) = this.server_connection_map.write().get_mut(&me) {
        // Read under the lock a change of it is said under.
        let offer = offering.host.offer();
        conn.hellos.set_exit(offer.map(|offer| ExitSays {
            offer,
            users: standings.told(),
            rooms: on.rooms,
        }));
    }
    let _asked = ask_anew(this, me);
    let this = this.clone();
    Ok(async move {
        let through = || tunnel_status(&this, me).and_then(|status| status.server);
        let stands = |peer| standings.on_arrival(peer);
        let store = HostKv::account(this.host_io(), me);
        let served = || offering.users();
        let reach = |peer| want(&this, me, peer);
        let over = tokio::select! {
            ended = runs => Over::Exit(ended),
            () = offering.admit_arrivals(&taps, through, stands) => Over::Session,
            () = keep(&this, me, &standings, &offering) => Over::Session,
            () = served_again::keep(&store, served, reach, tokio::time::sleep) => Over::Session,
        };
        say_exit(&this, me, None);
        over
    })
}
