//! The server's half of the VPN `Hello` exchange (docs/plans/vpn/03 §3.2, §3.4, §3.8): it opens
//! the negotiation lane on each member's client-server channel, records what each member's own
//! `Hello` says ([`LiveMembers`]), and sends each member the signed advertised list in its own
//! `Hello` (only to a member holding `UseVpn`). A new list, with a higher serial, goes to every
//! lane on a policy save, a member's change or link end, and every [`REISSUE_EVERY`].
//!
//! A self-hosted server that is itself an exit (07 §7.8, `super::exit`) also says `server` with
//! its own offer, in the same body as the list and to `UseVpn` holders only; its exit refuses an
//! ask from anyone else. Otherwise its role is off.

use super::advertise::{build_list, listable, next_serial, sign, REISSUE_EVERY};
use super::live::{LiveMembers, MemberSays};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_identity::server_id;
use citadel_logging::{debug, warn};
use citadel_sdk::citadel_negotiation::Hello;
use citadel_sdk::prelude::{NegotiationLane, NetworkError, PeerChannel, Ratchet, ServerVpnPolicy};
use citadel_sdk::vpn::citadel_vpn::SignedAdvertisedList;
use citadel_workspace_types::workspace_vpn::{VpnAdvertisePolicy, VpnServerCandidate};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;

/// Where the server's `Hello` to one member is sent again.
trait HelloLane: Send + Sync {
    fn resend(&self, hello: Hello) -> Result<(), NetworkError>;
}

impl<R: Ratchet> HelloLane for NegotiationLane<R> {
    fn resend(&self, hello: Hello) -> Result<(), NetworkError> {
        self.resend_hello(hello)
    }
}

struct Lane {
    generation: u64,
    user_id: String,
    lane: Arc<dyn HelloLane>,
}

#[derive(Default)]
struct State {
    live: LiveMembers,
    lanes: HashMap<u64, Lane>,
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
    let (signed, lanes) = {
        let mut state = advertiser.state.lock();
        let list = build_list(&chosen, &state.live, &prints, workspace, serial, now_ms);
        let signed = sign(&list, identity.key());
        state.list = Some(signed.clone());
        state.issued_ms = Some(now_ms);
        let lanes: Vec<(u64, String, Arc<dyn HelloLane>)> = state
            .lanes
            .iter()
            .map(|(cid, l)| (*cid, l.user_id.clone(), l.lane.clone()))
            .collect();
        (signed, lanes)
    };
    for (cid, user_id, lane) in lanes {
        let hello = answer::hello_to(kernel, cid, &user_id, Some(&signed), &policy).await;
        if let Err(err) = lane.resend(hello) {
            debug!(target: "citadel", "[WorkspaceVpn] list not sent to {user_id}: {err}");
        }
    }
    Ok(())
}

async fn issue_logged<R: Ratchet + Send + Sync + 'static>(kernel: &AsyncWorkspaceServerKernel<R>) {
    if let Err(err) = issue(kernel).await {
        warn!(target: "citadel", "[WorkspaceVpn] the advertised list was not issued: {err}");
    }
}

/// Opens `channel`'s lane for member `user_id` (account `cid`) before the channel is split, and
/// watches the member's `Hello`s until the link ends. A channel with no lane (an agent from
/// before it) is left alone: that member says no role.
pub async fn open_lane<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    channel: &mut PeerChannel<R>,
    cid: u64,
    user_id: &str,
) {
    let advertiser = kernel.vpn_advertiser();
    if advertiser.state.lock().list.is_none() {
        issue_logged(kernel).await;
    }
    let list = advertiser.state.lock().list.clone();
    let policy = match answer::policy(kernel).await {
        Ok(policy) => policy,
        Err(err) => {
            warn!(target: "citadel", "[WorkspaceVpn] {user_id}: the VPN policy is unreadable: {err}");
            VpnAdvertisePolicy::unchosen()
        }
    };
    let hello = answer::hello_to(kernel, cid, user_id, list.as_ref(), &policy).await;
    let lane = match channel.open_negotiation(hello) {
        Ok(lane) => lane,
        Err(why) => {
            debug!(target: "citadel", "[WorkspaceVpn] {user_id}: no negotiation lane ({why})");
            return;
        }
    };
    let generation = {
        let mut state = advertiser.state.lock();
        let generation = state.live.opened(cid, user_id);
        let lane: Arc<dyn HelloLane> = Arc::new(lane.clone());
        let user_id = user_id.to_string();
        state.lanes.insert(
            cid,
            Lane {
                generation,
                user_id,
                lane,
            },
        );
        generation
    };
    debug!(target: "citadel", "[WorkspaceVpn] {user_id}: negotiation lane open");
    start_reissuing(kernel);
    if refresh_due(kernel) {
        issue_soon(kernel);
    }
    let kernel = kernel.clone();
    drop(crate::platform::spawn(async move {
        watch(&kernel, &lane, cid, generation).await;
    }));
}

async fn watch<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    lane: &NegotiationLane<R>,
    cid: u64,
    generation: u64,
) {
    let advertiser = kernel.vpn_advertiser();
    let mut seen = 0;
    while let Ok((count, hello)) = lane.peer_hello_after(seen).await {
        seen = count;
        let says = MemberSays::from_hello(&hello);
        debug!(target: "citadel", "[WorkspaceVpn] {cid} says {:?}, offer: {}", says.roles, says.offer.is_some());
        let named = says.asks.is_some();
        let (changed, unnamed) = {
            let mut state = advertiser.state.lock();
            let before = state.live.asks(cid).is_some();
            (state.live.heard(cid, generation, says), before && !named)
        };
        if changed || refresh_due(kernel) {
            issue_soon(kernel);
        }
        // Each time it names accounts, even the same ones again (07 §7.10: every five minutes),
        // and once when it stops naming them.
        if named || unnamed {
            if let Err(err) = answer::answer_node(kernel, cid).await {
                warn!(target: "citadel", "[WorkspaceVpn] {cid} was not answered: {err}");
            }
        }
    }
    let went_offline = {
        let mut state = advertiser.state.lock();
        if state
            .lanes
            .get(&cid)
            .is_some_and(|l| l.generation == generation)
        {
            state.lanes.remove(&cid);
        }
        state.live.ended(cid, generation)
    };
    if went_offline {
        issue_soon(kernel);
    }
}

mod schedule;
use schedule::{issue_soon, refresh_due, start_reissuing};
pub use schedule::{may_change_use_vpn, reissue_soon};

mod answer;
mod reads;
use reads::fingerprints;
pub(crate) use reads::holds_use_vpn;
