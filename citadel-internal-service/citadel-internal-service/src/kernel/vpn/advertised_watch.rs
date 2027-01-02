//! Reads every `Hello` the workspace server sends on a session's client-server lane, and keeps
//! the VPN servers it offers (`Connection::vpn_servers`): the advertised list once [`check`] accepts
//! it, and the server's own offer once the server is known to be the account's. What a `Hello`
//! leaves out, or what fails a check, is offered no longer.

use super::advertised::{accepted, another_server_before, check, serials, NotAccepted};
use super::consents;
use super::list_key::{is_the_accounts, trusted, Pinned, Unpinned};
use super::store::StoreError;
use super::usable::offer_in;
use super::workspace_servers::WorkspaceServers;
use crate::kernel::conversations::kv::{ConversationKv, HostKv};
use crate::kernel::identity::{pin, signed_up_here};
use crate::kernel::reconnect::instance::Instance;
use crate::kernel::CitadelWorkspaceService;
use citadel_identity::{parse_username, MlDsa65Pk, Username};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::citadel_negotiation::{Hello, SettingId};
use citadel_sdk::prelude::{Ratchet, ServerId};
use citadel_sdk::vpn::citadel_vpn::{AdvertisedList, VpnHelloBody};

const LOG: &str = "citadel";

/// The link a watch was started on, and what the list is checked against for it.
struct Link {
    instance: Instance,
    /// The id the server named itself by when this link signed in.
    server: Option<ServerId>,
    username: String,
}

/// Watches session `cid`'s client-server lane, if its link has one, until the link ends. What a
/// link's lane says is kept only while the session still has that link.
pub(crate) fn watch<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let watched = this
        .server_connection_map
        .read()
        .get(&cid)
        .and_then(|conn| {
            let link = Link {
                instance: conn.instance,
                server: conn.resumes_under,
                username: conn.username.clone(),
            };
            Some((conn.hellos.server_lane().cloned()?, link))
        });
    let Some((lane, link)) = watched else {
        return;
    };
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        let mut seen = 0;
        while let Ok((count, hello)) = lane.peer_hello_after(seen).await {
            seen = count;
            let servers = take(&this, cid, &link, &hello).await;
            if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
                if conn.instance != link.instance {
                    return;
                }
                conn.vpn_servers = servers;
                let body = body(&hello);
                if let Some(says) = &body.server {
                    conn.vpn_standings.heard(says);
                }
                if let Some(on) = body.workspace_records {
                    conn.hellos.workspace_records(&conn.vpn_offering.host, on);
                }
            }
            super::records_follow::follow(&this, cid).await;
            super::signed_in::turn_on_again(&this, cid);
        }
    }));
}

/// What the server says to this session: its word on each account that asked to be confirmed to
/// this computer (07 §7.10), and the workspace's setting for records.
fn body(hello: &Hello) -> VpnHelloBody {
    let body = hello.body(SettingId::VPN);
    body.and_then(|body| VpnHelloBody::decode(body).ok())
        .unwrap_or_default()
}

/// The servers in `hello` this session accepts.
async fn take<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    link: &Link,
    hello: &Hello,
) -> WorkspaceServers {
    let store = HostKv::account(this.host_io(), cid);
    let session = link.server.map(|id| *id.as_bytes());
    let workspace = session.map(hex::encode);
    let known =
        async { Ok::<_, StoreError>((serials(&store).await?, consents::load(&store).await?)) };
    let (serials, consents) = match known.await {
        Ok(known) => known,
        Err(why) => {
            log::warn!(target: LOG, "[VPN] {cid}: {why:?}; the workspace's VPN servers are not accepted");
            return WorkspaceServers::default();
        }
    };
    let unpinned = Unpinned {
        plain_name: matches!(parse_username(&link.username), Ok(Username::Legacy(_))),
        signed_up_here: signed_up_here(this, cid).await,
        server_certified: this.server_certificate.is_required() || this.takes_uncertified_lists,
        another_server_before: workspace
            .as_ref()
            .is_some_and(|w| another_server_before(&serials, &consents, w)),
    };
    let pinned = pinned(this, cid).await;
    let last = workspace.as_ref().and_then(|w| serials.get(w).copied());
    let own = offer_in(hello).filter(|_| hello.vpn_roles().server);
    let own = own.filter(|_| match is_the_accounts(&pinned, unpinned, session) {
        Ok(()) => true,
        Err(why) => {
            log::warn!(target: LOG, "[VPN] {cid}: the workspace server's own offer was refused: {why:?}");
            false
        }
    });
    let key = |carried: Option<&[u8]>| trusted(&pinned, unpinned, carried, session);
    let list = take_list(&store, cid, hello, key, session, last).await;
    WorkspaceServers { own, list }
}

/// The list in `hello` this session accepts, recording its serial.
async fn take_list(
    store: &dyn ConversationKv,
    cid: u64,
    hello: &Hello,
    key: impl FnOnce(Option<&[u8]>) -> Result<MlDsa65Pk, NotAccepted>,
    session: Option<[u8; 32]>,
    last: Option<u64>,
) -> Option<AdvertisedList> {
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .ok()?;
    match check(hello, key, session, last, now_ms) {
        Ok(list) => {
            let list = list?;
            if let Err(why) = accepted(store, &hex::encode(session?), list.serial).await {
                log::warn!(target: LOG, "[VPN] {cid}: the list's serial was not kept ({why:?}); not accepted");
                return None;
            }
            Some(list)
        }
        Err(why) => {
            log::warn!(target: LOG, "[VPN] {cid}: the workspace's server list was refused: {why:?}");
            None
        }
    }
}

async fn pinned<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Pinned {
    match pin::load(this.remote(), cid).await {
        Ok(None) => Pinned::None,
        Ok(Some(pin)) => pin.server_pk.map_or(Pinned::FingerprintOnly, Pinned::Key),
        Err(why) => {
            log::warn!(target: LOG, "[VPN] {cid}'s pin is unreadable: {why}");
            Pinned::Unreadable
        }
    }
}

/// An unreadable record permits nothing.
async fn signed_up_here<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> bool {
    match signed_up_here::holds(this.remote().account_manager(), cid).await {
        Ok(here) => here,
        Err(why) => {
            log::warn!(target: LOG, "[VPN] whether {cid} signed up here is unreadable: {why}");
            false
        }
    }
}
