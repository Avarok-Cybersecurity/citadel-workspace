//! Reads every `Hello` the workspace server sends on a session's client-server lane, and keeps
//! the advertised list it carries once [`check`] accepts it (`Connection::vpn_list`). A `Hello`
//! without a list, or with one that fails a check, leaves the session offered no workspace server.

use super::advertised::{accepted, check, last_serial};
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::citadel_negotiation::{Hello, SettingId};
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::{AdvertisedList, Verdicts, VpnHelloBody};

const LOG: &str = "citadel";

/// Watches session `cid`'s client-server lane, if its link has one, until the link ends.
pub(crate) fn watch<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let lane = this
        .server_connection_map
        .read()
        .get(&cid)
        .and_then(|conn| conn.hellos.server_lane().cloned());
    let Some(lane) = lane else {
        return;
    };
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        let mut seen = 0;
        while let Ok((count, hello)) = lane.peer_hello_after(seen).await {
            seen = count;
            let list = take(&this, cid, &hello).await;
            if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
                conn.vpn_list = list;
                if let Some(verdicts) = verdicts(&hello) {
                    conn.vpn_verdicts.send_replace(Some(verdicts));
                }
            }
        }
    }));
}

/// The verdicts the server's `hello` carries on the accounts this session named.
fn verdicts(hello: &Hello) -> Option<Verdicts> {
    let body = hello.body(SettingId::VPN)?;
    VpnHelloBody::decode(body).ok()?.verdicts
}

/// The list in `hello` this session accepts, recording its serial.
async fn take<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    hello: &Hello,
) -> Option<AdvertisedList> {
    let workspace = this
        .server_connection_map
        .read()
        .get(&cid)
        .and_then(|conn| conn.resumes_under)
        .map(|id| *id.as_bytes());
    let server_pk = match crate::kernel::identity::pin::load(this.remote(), cid).await {
        Ok(pin) => pin.and_then(|pin| pin.server_pk),
        Err(why) => {
            log::warn!(target: LOG, "[VPN] {cid}'s pin is unreadable, so no server list: {why}");
            None
        }
    };
    let store = HostKv::account(this.host_io(), cid);
    let workspace_hex = workspace.map(hex::encode);
    let last = match &workspace_hex {
        Some(w) => match last_serial(&store, w).await {
            Ok(last) => last,
            Err(why) => {
                log::warn!(target: LOG, "[VPN] {cid}: {why:?}; the server list is not accepted");
                return None;
            }
        },
        None => None,
    };
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .ok()?;
    match check(hello, server_pk.as_ref(), workspace, last, now_ms) {
        Ok(Some(list)) => {
            let workspace_hex = workspace_hex?;
            if let Err(why) = accepted(&store, &workspace_hex, list.serial).await {
                log::warn!(target: LOG, "[VPN] {cid}: the list's serial was not kept ({why:?}); not accepted");
                return None;
            }
            Some(list)
        }
        Ok(None) => None,
        Err(why) => {
            log::warn!(target: LOG, "[VPN] {cid}: the workspace's server list was refused: {why:?}");
            None
        }
    }
}
