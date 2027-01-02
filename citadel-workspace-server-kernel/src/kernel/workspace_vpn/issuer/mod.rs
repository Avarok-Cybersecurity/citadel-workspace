//! The server's half of the VPN `Hello` exchange (docs/plans/vpn/03 §3.2, §3.4, §3.8): it opens
//! the negotiation lane on each member's client-server channel, records what each member's own
//! `Hello` says ([`LiveMembers`]), and sends each member the signed advertised list in its own
//! `Hello` (only to a member holding `UseVpn`). A new list, with a higher serial, goes to every
//! lane on a policy save, a member's change or link end, and every [`REISSUE_EVERY`].
//!
//! A self-hosted server that is itself an exit (07 §7.8, `super::exit`) also says `server` with
//! its own offer, in the same body as the list and to `UseVpn` holders only; its exit refuses an
//! ask from anyone else. Otherwise its role is off.
//!
//! The same lanes carry the confirmations of 07 §7.10: a member's `Hello` names the computers it
//! asks to be confirmed to, and the server's `Hello` to each of those tells it (`tell`).

use super::advertise::{build_list, listable, next_serial, sign, REISSUE_EVERY};
use super::confirm::{Confirmations, LinkId, Whose};
use super::live::{LiveMembers, MemberSays};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_identity::server_id;
use citadel_logging::{debug, warn};
use citadel_sdk::citadel_negotiation::Hello;
use citadel_sdk::prelude::{NegotiationLane, NetworkError, Ratchet, ServerVpnPolicy};
use citadel_sdk::vpn::citadel_vpn::{ServerSays, SignedAdvertisedList};
use citadel_workspace_types::workspace_vpn::VpnServerCandidate;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;

/// Where the server's `Hello` to one member is sent again.
pub trait HelloLane: Send + Sync {
    fn resend(&self, hello: Hello) -> Result<(), NetworkError>;
}

impl<R: Ratchet> HelloLane for NegotiationLane<R> {
    fn resend(&self, hello: Hello) -> Result<(), NetworkError> {
        self.resend_hello(hello)
    }
}

#[derive(Clone)]
struct Lane {
    whose: Whose,
    lane: Arc<dyn HelloLane>,
    /// What it was last told of the accounts that asked. Held while a `Hello` for this lane is
    /// made and sent: of two, the later one's reads stand.
    told: Arc<tokio::sync::Mutex<Option<ServerSays>>>,
}

#[derive(Default)]
struct State {
    live: LiveMembers,
    confirmations: Confirmations,
    lanes: HashMap<LinkId, Lane>,
    list: Option<SignedAdvertisedList>,
    /// When `list` was issued.
    issued_ms: Option<u64>,
    reissuing: bool,
    /// An issue is waiting out [`COALESCE`]; later changes ride it.
    pending: bool,
    /// The node's VPN switch, which the admin's choice sets; none before the node is built.
    policy: Option<ServerVpnPolicy>,
}

/// One per server, shared by every clone of the kernel.
#[derive(Clone, Default)]
pub struct VpnAdvertiser {
    state: Arc<Mutex<State>>,
}

/// Serialises issuing, so lists reach every lane in serial order.
static ISSUE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn protocol() -> u32 {
    *citadel_proto::constants::PROTOCOL_VERSION
}

impl VpnAdvertiser {
    /// Every member whose own `Hello` says it is a VPN server.
    pub fn candidates(&self) -> Vec<VpnServerCandidate> {
        self.state.lock().live.candidates()
    }

    pub(crate) fn set_policy(&self, policy: ServerVpnPolicy) {
        self.state.lock().policy = Some(policy);
    }

    /// Applies the admin's switch to the policy the node's clients are sent (decision 8): it
    /// opens TURN to VPN, never the server's own relay, which drops every VPN packet.
    pub(crate) fn allow_through_relays(&self, allowed: bool) {
        match &self.state.lock().policy {
            Some(policy) => policy.allow_through_relays(allowed),
            None => {
                debug!(target: "citadel", "[WorkspaceVpn] no node yet; VPN through relays stays off")
            }
        }
    }
}

/// Issues a new list and sends it to every lane. A server without an identity key signs none,
/// and members hear no servers from it.
pub async fn issue<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<(), NetworkError> {
    let _order = ISSUE_LOCK.lock().await;
    let Some(identity) = kernel.server_identity().clone() else {
        debug!(target: "citadel", "[WorkspaceVpn] no server identity: no VPN list is signed");
        return Ok(());
    };
    let policy = answer::policy(kernel).await?;
    let store = &kernel.domain_operations.backend_tx_manager;
    let advertiser = kernel.vpn_advertiser();
    let chosen = listable(&policy, &advertiser.state.lock().live);
    let prints = fingerprints(kernel, &chosen).await;
    let now_ms = crate::kernel::external_apps::now_ms()?;
    let serial = next_serial(store.workspace_vpn_list_serial().await?, now_ms);
    // Kept before any member sees it, so no restart can issue this serial again.
    store.save_workspace_vpn_list_serial(serial).await?;
    let workspace = server_id(identity.key().public_key());
    let lanes: Vec<LinkId> = {
        let mut state = advertiser.state.lock();
        let list = build_list(&chosen, &state.live, &prints, workspace, serial, now_ms);
        let signed = sign(&list, identity.key());
        state.list = Some(signed);
        state.issued_ms = Some(now_ms);
        state.lanes.keys().copied().collect()
    };
    for link in lanes {
        tell::say(kernel, link, tell::Why::News).await;
    }
    Ok(())
}

async fn issue_logged<R: Ratchet + Send + Sync + 'static>(kernel: &AsyncWorkspaceServerKernel<R>) {
    if let Err(err) = issue(kernel).await {
        warn!(target: "citadel", "[WorkspaceVpn] the advertised list was not issued: {err}");
    }
}

mod schedule;
use schedule::{issue_soon, refresh_due, start_reissuing};
pub use schedule::{may_change_a_word, may_change_use_vpn, reissue_soon};

mod answer;
mod lane;
mod reads;
mod tell;
mod words;
pub use lane::{ended, heard, joined, open_lane};
use reads::fingerprints;
pub(crate) use reads::holds_use_vpn;
pub use tell::{devices_revoked, tell_all_soon};
