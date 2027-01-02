//! The VPN switch outside the page: one click turns the VPN on with what the account has, or off.
//! It asks what the account's own window asks (requests/vpn.rs), so every window and every switch
//! show and change the one setting.

pub(super) mod last;
mod pick;
#[cfg(test)]
mod test_support;
mod words;

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, TrayVpn, VpnSettings, VpnView,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

use super::{block, drive, store};
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::CitadelWorkspaceService;
use pick::{Acting, SignedIn};
use words::Said;

/// How the VPN stands, once turned on or off where `set` asks for it.
pub(crate) async fn answer<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request_id: Uuid,
    set: Option<bool>,
) -> Result<TrayVpn, String> {
    let refused = match set {
        Some(on) => turn(this, on).await,
        None => None,
    };
    let mut shown = shown(this).await?;
    shown.request_id = Some(request_id);
    if let Some(Said(why, action)) = refused {
        shown.refused = Some(why.to_owned());
        shown.action = action;
    }
    Ok(shown)
}

/// Turns the VPN of the account a click acts on `on` or off. The answer: why it is not done.
async fn turn<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    on: bool,
) -> Option<Said<&'static str>> {
    let cid = match acting(this).await {
        Acting::Account(cid) => cid,
        Acting::SignedOut | Acting::Nobody if on => return Some(words::SIGN_IN),
        Acting::SignedOut | Acting::Nobody => {
            return block::end(this).await.err().map(|why| {
                log::warn!(target: "citadel", "[VPN] a switch did not end the block: {why:?}");
                words::NOT_OFF
            });
        }
    };
    let view = match window(this, cid, None).await {
        Ok(view) => view,
        Err(why) => return Some(why),
    };
    let settings = match (on, pick::server(&view)) {
        (true, Ok(server)) => VpnSettings {
            enabled: true,
            server,
            ..view.settings
        },
        (true, Err(why)) => return Some(words::refusal(why)),
        (false, _) => VpnSettings {
            enabled: false,
            ..view.settings
        },
    };
    window(this, cid, Some(settings)).await.err()
}

async fn shown<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) -> Result<TrayVpn, String> {
    let stands = |on, can_switch, Said(line, action): Said<String>| TrayVpn {
        cid: 0,
        request_id: None,
        available: true,
        on,
        can_switch,
        connecting: false,
        line,
        account: None,
        refused: None,
        action,
    };
    let cid = match acting(this).await {
        Acting::Account(cid) => cid,
        Acting::SignedOut | Acting::Nobody => {
            // A helper that does not answer blocks nothing that a click here could end.
            let blocks = block::now(this).await.unwrap_or(false);
            return Ok(match blocks {
                true => stands(true, true, Said(words::BLOCKED.to_owned(), None)),
                false => {
                    let Said(line, action) = words::SIGN_IN;
                    stands(false, false, Said(line.to_owned(), action))
                }
            });
        }
    };
    let view = window(this, cid, None).await;
    let view = view.map_err(|Said(why, _)| why.to_owned())?;
    let sessions = this.server_connection_map.read();
    let name = sessions.get(&cid).map(|conn| conn.username.clone());
    Ok(TrayVpn {
        account: name.filter(|_| sessions.len() > 1),
        connecting: words::connecting(&view),
        ..stands(words::switched_on(&view), true, words::line(&view))
    })
}

/// The account a click acts on now.
async fn acting<T: IOInterface + Sync, R: Ratchet>(this: &CitadelWorkspaceService<T, R>) -> Acting {
    let cids: Vec<u64> = this.server_connection_map.read().keys().copied().collect();
    let mut accounts = Vec::with_capacity(cids.len());
    for cid in cids {
        let saved = store::load(&HostKv::account(this.host_io(), cid)).await;
        let on = saved.is_ok_and(|settings| settings.enabled);
        accounts.push(SignedIn { cid, on });
    }
    let last = last::last(&HostKv::global(this.host_io())).await;
    let last = last.unwrap_or_else(|why| {
        log::warn!(target: "citadel", "[VPN] whose VPN was on last is unreadable: {why:?}");
        None
    });
    pick::account(&accounts, drive::holder(&this.vpn_tunnels), last)
}

/// What account `cid`'s own window is answered: with `set`, once that is saved and carried out.
async fn window<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    set: Option<VpnSettings>,
) -> Result<VpnView, Said<&'static str>> {
    let request_id = Uuid::new_v4();
    let request = match set {
        Some(settings) => InternalServiceRequest::SetVpnSettings {
            request_id,
            cid,
            settings,
        },
        None => InternalServiceRequest::GetVpnSettings { request_id, cid },
    };
    match crate::kernel::requests::vpn_answer(this, request).await {
        InternalServiceResponse::VpnSettings(view) => Ok(view),
        InternalServiceResponse::VpnSettingsFailure(failure) => Err(words::refusal(failure.reason)),
        other => unreachable!("not an answer to a VPN request: {other:?}"),
    }
}
