//! Whether Citadel's own traffic goes through the VPN too, as each account chose it: noted before
//! the account's first connection, kept to while its VPN is on, and told to the workspace's
//! server, which then keeps this computer's address from other members.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::{VpnCarrier, VpnSendThrough, VpnSettings, VpnState};
use citadel_sdk::prelude::{NodeRemote, NodeResult, PeerEvent, PeerSignal, Ratchet};
use tokio::sync::watch;

use super::other_end::OtherEnd;
use super::own_egress::{note, on_server, traffic, CAN_INCLUDE_CITADEL};
use super::own_traffic::OwnTraffic;
use super::store;
use super::tunnel::ask::TunnelStatus;
use super::unattended::choices::asks_for;
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::requests::peer::query_server_peer_list;
use crate::kernel::server_host;
use crate::kernel::CitadelWorkspaceService;

/// Whether `settings` have Citadel's own traffic go through the VPN; `None` with the VPN off. A
/// VPN for chosen networks only is no way for all of it.
pub(super) fn included(settings: &VpnSettings) -> Option<bool> {
    included_where(settings, CAN_INCLUDE_CITADEL)
}

/// The same on a system that can hold Citadel's own connections to the tunnel, or cannot.
fn included_where(settings: &VpnSettings, can: bool) -> Option<bool> {
    let whole = settings.send_through == VpnSendThrough::All;
    let include = settings.include_citadel == Some(true) && whole && can;
    settings.enabled.then_some(include)
}

/// Before the agent's first sign-in: the server of every account it holds, and what each chose last.
pub(crate) async fn before_sign_in<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) {
    let file = this.vpn_startup.as_deref();
    let file = file.and_then(|file| asks_for(&file.startup));
    if let Some((cid, include)) = file {
        let _changed = note(|traffic| traffic.saved(cid, include));
    }
    let store = this.remote().account_manager().get_persistence_handler();
    let held = match store.get_clients_metadata(None).await {
        Ok(held) => held,
        Err(why) => {
            log::error!(target: "citadel", "[VPN] the accounts are unreadable, so each one's choice for Citadel's own traffic counts once it is signed in: {}", why.into_string());
            return;
        }
    };
    for cid in held.iter().map(|account| account.cid) {
        match server_host::load_from(store, cid).await {
            Ok(Some(host)) => on_server(cid, &host),
            Ok(None) => {}
            Err(why) => log::error!(target: "citadel", "[VPN] {cid}'s server is unreadable: {why}"),
        }
        match store::load(&HostKv::account(this.host_io(), cid)).await {
            Ok(settings) => {
                if let Some(include) = included(&settings) {
                    let _changed = note(|traffic| traffic.saved(cid, include));
                }
            }
            Err(why) => {
                log::error!(target: "citadel", "[VPN] {cid}'s saved settings are unreadable: {why:?}")
            }
        }
    }
}

/// Account `cid` asks for a VPN with `settings`; `None`: it has none on.
pub(crate) fn chose<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    settings: Option<&VpnSettings>,
) {
    let include = settings.and_then(included);
    changed(this, |traffic| traffic.chose(cid, include));
}

/// Notes a `change` of who asks for what, and has what goes another way since made again.
pub(super) fn changed<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    change: impl FnOnce(&mut OwnTraffic),
) {
    let included = || traffic(|traffic| traffic.includes_citadel());
    let before = included();
    let _changed = note(change);
    if included() != before {
        drop(crate::rt::spawn(change_ways(this.clone())));
    }
}

/// No tunnel starts for account `cid`: its VPN is off, or waits for a server to use.
pub(super) async fn none_starts<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    match store::load(&HostKv::account(this.host_io(), cid)).await {
        Ok(settings) => chose(this, cid, Some(&settings)),
        Err(why) => log::warn!(target: "citadel", "[VPN] {cid}'s settings: {why:?}"),
    }
}

/// Every account's server is told, and then every connection that goes another way is made again:
/// the other order would have the server pass this computer's address on once more.
async fn change_ways<T: IOInterface + Sync, R: Ratchet>(this: CitadelWorkspaceService<T, R>) {
    let sessions: Vec<u64> = this.server_connection_map.read().keys().copied().collect();
    let told = sessions.into_iter().map(|cid| tell_server(&this, cid));
    futures::future::join_all(told).await;
    make_again(&this);
}

fn make_again<T, R: Ratchet>(this: &CitadelWorkspaceService<T, R>) {
    #[cfg(unix)]
    super::own_door::cut_the_changed();
    this.supervisors.ways_changed();
}

/// Has account `cid`'s server know whether to keep its address, and notes whether it does.
pub(crate) async fn tell_server<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let remote = {
        let sessions = this.server_connection_map.read();
        sessions
            .get(&cid)
            .map(|conn| NodeRemote::clone(&conn.client_server_remote))
    };
    let Some(remote) = remote else {
        return;
    };
    let withhold = traffic(|traffic| traffic.includes_citadel());
    let wish = PeerSignal::AddressWish {
        session_cid: cid,
        withhold,
        kept: None,
    };
    let answered = query_server_peer_list(&remote, cid, wish, |event| match event {
        NodeResult::PeerEvent(PeerEvent {
            event: PeerSignal::AddressWish {
                kept: Some(kept), ..
            },
            ..
        }) => Some(Ok(kept)),
        _ => None,
    });
    let kept = answered.await.unwrap_or_else(|why| {
        log::warn!(target: "citadel", "[VPN] {cid}'s server did not say whether it keeps the address: {why}");
        false
    });
    let news = this
        .vpn_block
        .wishes
        .answered(cid, withhold.then_some(kept));
    if news {
        super::windows::tell(this, cid).await;
    }
}

/// Account `cid` signed in: its server is told where the VPN has Citadel's own traffic.
pub(crate) async fn signed_in<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    if traffic(|traffic| traffic.includes_citadel()) {
        tell_server(this, cid).await;
    }
}

/// Account `cid`'s tunnel is about to be opened toward `server`. False when the connection there
/// went through the tunnel, which cannot carry itself: it is made again first.
pub(crate) fn toward<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    server: u64,
) -> bool {
    use citadel_io::egress::Side;
    let link = OtherEnd::of(server).link_of(cid);
    let outside = traffic(|traffic| traffic.side(Some(link)) == Side::Outside);
    let _changed = note(|traffic| traffic.toward(cid, server));
    if !outside {
        make_again(this);
    }
    outside
}

/// Notes what account `cid`'s tunnel runs over, and that its VPN is off once it was turned off,
/// by whomever, for as long as the tunnel has a status to tell.
pub(crate) async fn follow<T: IOInterface + Sync, R: Ratchet>(
    this: CitadelWorkspaceService<T, R>,
    cid: u64,
    mut status: watch::Receiver<TunnelStatus>,
) {
    while status.changed().await.is_ok() {
        let now = status.borrow_and_update().clone();
        let off = {
            let tunnels = this.vpn_tunnels.lock();
            tunnels.get(&cid).is_some_and(|t| !t.settings.enabled)
        };
        if off {
            changed(&this, |traffic| traffic.turned_off(cid));
            continue;
        }
        let carrier = now.live.and_then(|live| live.carrier);
        let (VpnState::Connected, Some(server), Some(carrier)) = (now.state, now.server, carrier)
        else {
            continue;
        };
        let volunteer = match carrier {
            VpnCarrier::Contact { cid } => cid,
            VpnCarrier::Direct | VpnCarrier::Relay { .. } => None,
        };
        let moved = note(|traffic| traffic.runs(cid, server, volunteer));
        if moved && traffic(|traffic| traffic.includes_citadel()) {
            make_again(&this);
        }
    }
}

#[cfg(test)]
#[path = "own_choice_tests.rs"]
mod tests;
