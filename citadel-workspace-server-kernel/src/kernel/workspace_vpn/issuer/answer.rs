//! The server's `Hello` to one member: the list and its own offer to a `UseVpn` holder, and to a
//! node that named accounts its verdicts on them (07 §7.10). Only a node the admin advertises is
//! answered about any account; any other is told it is not advertised.

use super::reads::{holds_use_vpn, uses_vpn};
use super::{protocol, HelloLane};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::workspace_vpn::advertise::{member_hello, SentList};
use citadel_logging::{debug, warn};
use citadel_sdk::citadel_negotiation::Hello;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_sdk::vpn::citadel_vpn::{answer, SignedAdvertisedList, Verdicts, MAX_ASKED};
use citadel_workspace_types::workspace_vpn::VpnAdvertisePolicy;
use std::collections::BTreeSet;
use std::sync::Arc;

/// The admin's choice of nodes, or none chosen yet.
pub(super) async fn policy<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<VpnAdvertisePolicy, NetworkError> {
    Ok(kernel
        .domain_operations
        .backend_tx_manager
        .workspace_vpn_policy()
        .await?
        .unwrap_or_else(VpnAdvertisePolicy::unchosen))
}

/// The server's `Hello` to member `user_id` on account `cid`, with `list` if it holds `UseVpn`.
pub(super) async fn hello_to<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
    user_id: &str,
    list: Option<&SignedAdvertisedList>,
    policy: &VpnAdvertisePolicy,
) -> Hello {
    let asks = kernel
        .vpn_advertiser()
        .state
        .lock()
        .live
        .asks(cid)
        .map(<[u64]>::to_vec);
    let verdicts = match asks {
        Some(asks) => Some(verdicts(kernel, cid, &asks, policy).await),
        None => None,
    };
    let own = kernel.vpn_exit().offer();
    let uses = uses_vpn(kernel, user_id).await;
    let identity = kernel.server_identity().as_ref();
    let list = list.zip(identity).map(|(signed, identity)| SentList {
        signed,
        key: identity.key().public_key(),
    });
    member_hello(protocol(), list, own.as_ref(), uses, verdicts)
}

/// The verdicts on the accounts node `cid` named. An account with no live connection here is
/// not one this server can say holds the permission now, and one whose roles cannot be read is
/// refused rather than guessed.
async fn verdicts<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
    asks: &[u64],
    policy: &VpnAdvertisePolicy,
) -> Verdicts {
    let advertised = policy.advertised.contains(&cid);
    let mut held = BTreeSet::new();
    if advertised && asks.len() <= MAX_ASKED {
        for asked in asks {
            let Some(user_id) = kernel.connected_users.account_of(*asked) else {
                continue;
            };
            match holds_use_vpn(kernel, &user_id).await {
                Ok(true) => drop(held.insert(*asked)),
                Ok(false) => {}
                Err(err) => {
                    warn!(target: "citadel", "[WorkspaceVpn] UseVpn of {user_id} unreadable, so no: {err}")
                }
            }
        }
    }
    answer(asks, advertised, |asked| held.contains(&asked))
}

/// Sends node `cid` the server's `Hello` again, with fresh verdicts.
pub(super) async fn answer_node<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
) -> Result<(), NetworkError> {
    let (lane, user_id, list): (Arc<dyn HelloLane>, String, Option<SignedAdvertisedList>) = {
        let state = kernel.vpn_advertiser().state.lock();
        let Some(lane) = state.lanes.get(&cid) else {
            return Ok(());
        };
        (lane.lane.clone(), lane.user_id.clone(), state.list.clone())
    };
    let policy = policy(kernel).await?;
    let hello = hello_to(kernel, cid, &user_id, list.as_ref(), &policy).await;
    lane.resend(hello)?;
    debug!(target: "citadel", "[WorkspaceVpn] {cid} answered on the accounts it named");
    Ok(())
}
