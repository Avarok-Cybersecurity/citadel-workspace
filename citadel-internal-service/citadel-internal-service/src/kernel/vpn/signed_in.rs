//! An account signed in again: the tunnel it has is told, and one it had on when the agent last
//! ran is made again from its saved settings (docs/plans/vpn/24 §24.3), over whatever block the
//! helper kept for it.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::{VpnServerChoice, VpnSettings};
use citadel_internal_service_types::VpnSupport;
use citadel_sdk::prelude::Ratchet;

use super::tunnel::ask::Ask;
use super::tunnel::handle::{automatic_server, chosen_server, TunnelHandle};
use super::{consents, drive, ended, store, KeyDoubt};
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::reconnect::pinned_server::{standing, Standing};
use crate::kernel::reconnect::LinkState;
use crate::kernel::{CitadelWorkspaceService, Connection};

/// Called as account `cid`'s session is recorded. No tunnel runs on it unless its server is the
/// one the account pinned.
pub(crate) fn on_sign_in<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let session = {
        let sessions = this.server_connection_map.read();
        sessions
            .get(&cid)
            .map(|conn| (conn.instance, conn.resumes_under))
    };
    let Some((instance, server)) = session else {
        return;
    };
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        let doubt = doubt_noted(&this, cid, standing(&this, cid, server).await).await;
        if doubt.is_none() {
            let mut sessions = this.server_connection_map.write();
            let same = sessions
                .get_mut(&cid)
                .filter(|conn| conn.instance == instance);
            if let Some(conn) = same.filter(|conn| conn.link == LinkState::Up) {
                conn.hellos.server_is_known();
            }
        }
        {
            // The session it was asked about, and up: a later one asks for itself.
            let tunnels = this.vpn_tunnels.lock();
            let sessions = this.server_connection_map.read();
            let same =
                |conn: &Connection<R>| conn.instance == instance && conn.link == LinkState::Up;
            if !sessions.get(&cid).is_some_and(same) {
                return;
            }
            if let Some(tunnel) = tunnels.get(&cid) {
                tunnel.ask(doubt.map_or(Ask::SessionBack, |doubt| Ask::ServerKey { doubt }));
            }
        }
        match doubt {
            None => {
                turn_on_again(&this, cid);
                super::lend::again(&this, cid).await;
            }
            Some(_) => super::lend::server_doubted(&this, cid).await,
        }
        super::own_choice::signed_in(&this, cid).await;
    }));
}

/// What a tunnel is told of a server that is `standing` to its account.
pub(super) fn doubt_of(standing: Standing) -> Option<KeyDoubt> {
    match standing {
        Standing::Holds => None,
        Standing::NamesNoKey => Some(KeyDoubt::NotNamed),
        Standing::Unreadable => Some(KeyDoubt::Unreadable),
        Standing::Another(_) => Some(KeyDoubt::Another),
    }
}

/// The doubt `standing` gives, saved where only the person may end what it stops.
pub(super) async fn doubt_noted<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    standing: Standing,
) -> Option<KeyDoubt> {
    let doubt = doubt_of(standing);
    if doubt == Some(KeyDoubt::Another) {
        if let Err(why) = store::key_changed(&HostKv::account(this.host_io(), cid)).await {
            log::error!(target: "citadel", "[VPN] {cid}'s changed server key is not saved: a restart may turn its VPN on again: {why:?}");
        }
    }
    doubt
}

/// The doubt about the server account `cid` is signed in to now.
pub(crate) async fn doubt_now<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Option<KeyDoubt> {
    let server = {
        let sessions = this.server_connection_map.read();
        sessions.get(&cid).and_then(|conn| conn.resumes_under)
    };
    doubt_noted(this, cid, standing(this, cid, server).await).await
}

/// What a tunnel that nobody turned on just now is told: after another key it waits for the
/// person, whoever answers now, and also where that cannot be read.
pub(super) fn doubt_by_itself(
    doubt: Option<KeyDoubt>,
    changed_before: Result<bool, store::StoreError>,
) -> Option<KeyDoubt> {
    match (doubt, changed_before) {
        (None, Ok(false)) => None,
        (None, Ok(true)) => Some(KeyDoubt::Another),
        (None, Err(_)) => Some(KeyDoubt::Unreadable),
        (doubt, _) => doubt,
    }
}

/// Starts the tunnel account `cid`'s saved settings ask for, unless one runs for them. Asked again when
/// the workspace's list arrives, which `Automatic` picks from.
pub(crate) fn turn_on_again<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    // A start-up file's account has no saved choice: its loop asks for the tunnel.
    if this.vpn_startup.is_some() {
        return;
    }
    // One that was turned off without its settings (a sign-out, a page with no account) is asked
    // for again by them.
    let asked_for = |tunnel: &TunnelHandle| tunnel.settings.enabled;
    if this.vpn_tunnels.lock().get(&cid).is_some_and(asked_for) {
        return;
    }
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        let reading = crate::kernel::requests::vpn_reading_now(&this, cid).await;
        if ended::settle(&this, cid, reading.ended).await {
            return super::own_choice::chose(&this, cid, None);
        }
        match saved(&this, cid).await {
            Ok(Some((settings, server))) => start_again(&this, cid, settings, server).await,
            Ok(None) => super::own_choice::none_starts(&this, cid).await,
            Err(why) => {
                log::warn!(target: "citadel", "[VPN] {cid}'s saved settings are unreadable, so its tunnel stays off: {why:?}")
            }
        }
    }));
}

/// The settings `cid` saved with VPN on, and the server they name now.
async fn saved<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Result<Option<(VpnSettings, u64)>, store::StoreError> {
    let kv = HostKv::account(this.host_io(), cid);
    let settings = store::load(&kv).await?;
    if !settings.enabled {
        return Ok(None);
    }
    let server = match settings.server {
        VpnServerChoice::Automatic => {
            let agreed = consents::load(&kv).await?;
            let sessions = this.server_connection_map.read();
            sessions.get(&cid).and_then(|conn| {
                let key = drive::server_key(conn)?;
                let list = conn.vpn_list.as_ref()?;
                let offered = super::advertised::offered(list, &agreed, Some(&key));
                automatic_server(agreed.workspace_for(&key).is_some(), &offered)
            })
        }
        named => chosen_server(named),
    };
    Ok(server.map(|server| (settings, server)))
}

async fn start_again<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    settings: VpnSettings,
    server: u64,
) {
    let reading = crate::kernel::requests::vpn_reading_now(this, cid).await;
    if reading.support != VpnSupport::Ready {
        log::warn!(target: "citadel", "[VPN] {cid}'s tunnel is not made again: {:?}", reading.support);
        return;
    }
    log::info!(target: "citadel", "[VPN] {cid}'s tunnel through {server} is made again");
    drive::turn_on(this, cid, &settings, server, Some(reading.held)).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn after_another_key_the_known_one_does_not_bring_the_tunnel_back() {
        let another = Some(KeyDoubt::Another);
        assert_eq!(doubt_by_itself(None, Ok(false)), None);
        assert_eq!(doubt_by_itself(None, Ok(true)), another);
        assert_eq!(doubt_by_itself(another, Ok(false)), another);
        let unreadable = Err(store::StoreError::Io("disk".into()));
        let waits = Some(KeyDoubt::Unreadable);
        assert_eq!(doubt_by_itself(None, unreadable), waits);
    }
}
