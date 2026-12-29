//! Where each account's `wss://` server last answered, kept over a restart of the agent. A block
//! that outlives the agent drops DNS, and the agent has to reach its server through it before the
//! block's ten minutes are up (12 §12.3).
//!
//! An address says only where to dial. Who answers is decided by the server's certificate and its
//! pinned identity, as on any other sign-in, so only a server that shows a certificate is saved,
//! and nothing is where the agent takes any certificate.
//!
//! It is in the account's own byte map, beside the server's host (`server_host`): the account's
//! file is this person's alone, and an account that is removed takes it along.

use std::net::SocketAddr;
use std::time::Duration;

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_io::egress;
use citadel_sdk::prelude::{load_server_endpoint, Ratchet, WebSocketEndpoint};
use citadel_user::account_manager::AccountManager;
use citadel_vpn_helper_client::{HelperStatus, Stuck};

use super::own_connections::as_the_helper_counts;
use crate::kernel::CitadelWorkspaceService;

const KEY: &str = "_AGENT_SERVER_ADDRESSES";
const SUB_KEY: &str = "last";
/// The account's own entries, as opposed to any peer's.
const SELF_PEER_CID: u64 = 0;
/// A server behind an edge has a few of each family.
const MOST: usize = 16;

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Keeps where each `wss://` server answered over a restart. Only for an agent that verifies
    /// certificates: an address nobody proves a name at is not one to go back to.
    pub fn with_saved_server_addresses(mut self) -> Self {
        self.saves_server_addresses = true;
        self
    }
}

/// Before the agent's first sign-in: whether a block is on, and where the servers were.
pub(crate) async fn before_sign_in<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) {
    super::own_choice::before_sign_in(this).await;
    block_is_on(this, &crate::kernel::requests::vpn_helper_now(this).await);
    if this.saves_server_addresses {
        remember_all(this.remote().account_manager()).await;
    }
}

/// Has the agent's own connections know the block `helper` tells of, if any: a helper that was
/// busy at the start says it later.
pub(crate) fn block_is_on<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    helper: &HelperStatus,
) {
    if let Some(left) = block_left(helper) {
        super::start::own_connections(this).blocked(Some(left));
    }
}

/// The block this agent found as it started is over: it may ask the network again, unless a tunnel
/// of its own has begun since.
pub(crate) fn block_is_over<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) {
    let tunnels = this.vpn_tunnels.lock();
    if tunnels.is_empty() {
        super::start::own_connections(this).let_go();
    }
}

/// The most that is left of a block, by what its helper says. One whose saved state cannot be read
/// says no time: a block that is there lasts no longer than its limit.
fn block_left(helper: &HelperStatus) -> Option<Duration> {
    match helper {
        HelperStatus::Ready {
            hold_left_secs: Some(left),
            ..
        } => Some(as_the_helper_counts(Duration::from_secs((*left).into()))),
        HelperStatus::RecoveryFailed { at: Stuck::Journal } => {
            Some(Duration::from_secs(super::KILL_SWITCH_HOLD_SECS.into()))
        }
        _ => None,
    }
}

/// The account signed in, so its server answered.
pub(crate) async fn signed_in<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    if !this.saves_server_addresses {
        return;
    }
    if let Err(why) = save(this.remote().account_manager(), cid).await {
        log::warn!(target: "citadel", "[VPN] {cid}: its server's address was not saved: {why}");
    }
}

async fn remember_all<R: Ratchet>(accounts: &AccountManager<R, R>) {
    let store = accounts.get_persistence_handler();
    let held = match store.get_clients_metadata(None).await {
        Ok(held) => held,
        Err(why) => {
            log::warn!(target: "citadel", "[VPN] saved server addresses cannot be read: {}", why.into_string());
            return;
        }
    };
    for cid in held.iter().map(|account| account.cid) {
        match load(accounts, cid).await {
            Ok(Some((server, found))) => egress::remember(&server.host(), server.port(), found),
            Ok(None) => {
                log::info!(target: "citadel", "[VPN] {cid}: no saved server address");
            }
            Err(why) => {
                log::warn!(target: "citadel", "[VPN] {cid}: its saved server address cannot be read: {why}");
            }
        }
    }
}

/// The account's server, when it shows a certificate.
async fn server<R: Ratchet>(
    accounts: &AccountManager<R, R>,
    cid: u64,
) -> Result<Option<WebSocketEndpoint>, String> {
    let server = load_server_endpoint(accounts, cid)
        .await
        .map_err(|why| why.into_string())?;
    Ok(server.filter(WebSocketEndpoint::is_secure))
}

async fn load<R: Ratchet>(
    accounts: &AccountManager<R, R>,
    cid: u64,
) -> Result<Option<(WebSocketEndpoint, Vec<SocketAddr>)>, String> {
    let Some(server) = server(accounts, cid).await? else {
        return Ok(None);
    };
    let saved = accounts
        .get_persistence_handler()
        .get_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY)
        .await
        .map_err(|why| why.into_string())?;
    let Some(saved) = saved else {
        return Ok(None);
    };
    Ok(Some((server, read(&saved)?)))
}

async fn save<R: Ratchet>(accounts: &AccountManager<R, R>, cid: u64) -> Result<(), String> {
    let Some(server) = server(accounts, cid).await? else {
        return Ok(());
    };
    let Some(found) = egress::outside(&server.host(), server.port()) else {
        return Ok(());
    };
    let _previous = accounts
        .get_persistence_handler()
        .store_byte_map_value(cid, SELF_PEER_CID, KEY, SUB_KEY, written(&found))
        .await
        .map_err(|why| why.into_string())?;
    Ok(())
}

fn written(found: &[SocketAddr]) -> Vec<u8> {
    let each: Vec<_> = found.iter().take(MOST).map(ToString::to_string).collect();
    each.join("\n").into_bytes()
}

fn read(saved: &[u8]) -> Result<Vec<SocketAddr>, String> {
    let text = std::str::from_utf8(saved).map_err(|why| why.to_string())?;
    let found: Result<Vec<SocketAddr>, _> = text.lines().map(str::parse).collect();
    let found = found.map_err(|why| why.to_string())?;
    match found.len() {
        1..=MOST => Ok(found),
        n => Err(format!("{n} addresses")),
    }
}

#[cfg(test)]
#[path = "server_addresses_tests.rs"]
mod tests;
