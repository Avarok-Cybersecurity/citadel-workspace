//! `GetVpnOffer` and `SetVpnOffer`: the choice is the account's own, kept under the agent's
//! reserved keys.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn_offer::{
    VpnOffer, VpnOfferFailure, VpnOfferRefusal, VpnOfferState, VpnOfferView,
};
use citadel_internal_service_types::InternalServiceResponse;
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

use super::{apply, machine, rules, session};
use crate::kernel::conversations::kv::{ConversationKv, HostKv};
use crate::kernel::session_route::SessionRoute;
use crate::kernel::CitadelWorkspaceService;

const OFFER_KEY: &str = "agent:vpn-offer";

/// What account `cid` chose. A record this build cannot read is an error, never read as none.
pub(super) async fn saved<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Result<VpnOffer, String> {
    let store = HostKv::account(this.host_io(), cid);
    match store.get(OFFER_KEY).await? {
        Some(bytes) => serde_json::from_slice(&bytes).map_err(|why| why.to_string()),
        None => Ok(VpnOffer::unchosen()),
    }
}

/// Answers `window`'s request for account `cid`: with `set`, once that is saved and applied, and
/// told to the account's other windows.
pub(crate) async fn respond<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    window: Uuid,
    (cid, request_id): (u64, Uuid),
    set: Option<VpnOffer>,
) -> InternalServiceResponse {
    let sets = set.is_some();
    let changed = match set {
        Some(offer) => save_and_apply(this, cid, offer).await,
        None => Ok(()),
    };
    let view = match changed {
        Ok(()) => view(this, cid, Some(request_id)).await,
        Err(reason) => Err(reason),
    };
    match view {
        Ok(view) => {
            if sets {
                let request_id = None;
                let told = VpnOfferView {
                    request_id,
                    ..view.clone()
                };
                let told = InternalServiceResponse::VpnOfferNotification(told);
                let _told = route(this, cid).map(|route| route.send_to_others(window, told));
            }
            InternalServiceResponse::VpnOffer(view)
        }
        Err(reason) => InternalServiceResponse::VpnOfferFailure(VpnOfferFailure {
            cid,
            request_id: Some(request_id),
            reason,
        }),
    }
}

async fn save_and_apply<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    offer: VpnOffer,
) -> Result<(), VpnOfferRefusal> {
    rules::check(&offer)?;
    let session = session(this, cid).ok_or(VpnOfferRefusal::Unavailable)?;
    if offer.enabled {
        if crate::kernel::vpn::signed_in::doubt_now(this, cid)
            .await
            .is_some()
        {
            return Err(VpnOfferRefusal::Unavailable);
        }
        if session.lent.state() != VpnOfferState::On {
            let can = machine::can_lend(this, cid).await;
            can.map_err(VpnOfferRefusal::CannotLend)?;
        }
    } else {
        // Before anything that may fail: turned off is off, saved or not.
        apply(this, cid, &offer).await;
    }
    let saved = save(this, cid, &offer).await;
    if saved.is_err() && !offer.enabled {
        tell(this, cid).await;
    }
    saved?;
    if offer.enabled {
        apply(this, cid, &offer).await;
    }
    Ok(())
}

async fn save<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    offer: &VpnOffer,
) -> Result<(), VpnOfferRefusal> {
    let unavailable = |why: String| {
        log::error!(target: "citadel", "[VPN] {cid}'s lending could not be saved: {why}");
        VpnOfferRefusal::Unavailable
    };
    let bytes = serde_json::to_vec(offer).map_err(|why| unavailable(why.to_string()))?;
    let store = HostKv::account(this.host_io(), cid);
    store.set(OFFER_KEY, bytes).await.map_err(unavailable)
}

async fn view<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    request_id: Option<Uuid>,
) -> Result<VpnOfferView, VpnOfferRefusal> {
    let offer = saved(this, cid).await.map_err(|why| {
        log::error!(target: "citadel", "[VPN] {cid}'s lending is unreadable: {why}");
        VpnOfferRefusal::Unavailable
    })?;
    let session = session(this, cid).ok_or(VpnOfferRefusal::Unavailable)?;
    let state = session.lent.state();
    let cannot_lend = match state {
        VpnOfferState::On => None,
        VpnOfferState::Off | VpnOfferState::Ended { .. } => {
            machine::can_lend(this, cid).await.err()
        }
    };
    Ok(VpnOfferView {
        cid,
        request_id,
        offer,
        cannot_lend,
        state,
        used_by: session.offering.users(),
        cannot_write: None,
    })
}

fn route<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Option<SessionRoute> {
    let sessions = this.server_connection_map.read();
    let subscribers = sessions.get(&cid)?.subscribers.clone();
    let clients = this.tx_to_localhost_clients.clone();
    Some(SessionRoute::new(subscribers, clients))
}

/// Tells every window of account `cid` how its lending stands.
pub(crate) async fn tell<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    // Signed out: no window shows the account.
    let Some(route) = route(this, cid) else {
        return;
    };
    match view(this, cid, None).await {
        Ok(view) => {
            route.send(InternalServiceResponse::VpnOfferNotification(view));
        }
        Err(why) => log::warn!(target: "citadel", "[VPN] no view of {cid}'s lending: {why:?}"),
    }
}
