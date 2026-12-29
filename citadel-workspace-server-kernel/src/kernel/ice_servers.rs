//! `GetIceServers`: short-lived relay (TURN) credentials for a member's agent.
//!
//! The kernel decides WHO may have relay servers; it never mints them. Minting is I/O against a
//! provider holding a long-lived API key, so it belongs to the host the kernel runs in, which
//! passes an `IceServerSource` when it builds the kernel (`run_server_on`). A kernel built with
//! none answers `IceServersUnavailable`: there is no fallback list and no default provider.

use citadel_workspace_types::ice::IceServer;
use citadel_workspace_types::roles::RoleDefinition;
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::WorkspaceProtocolResponse;
use std::sync::Arc;

/// Who the credentials are for. The host keys its cache and its rate limit on it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IceServerMember {
    pub user_id: String,
}

/// What a host hands back: the servers, and when their credentials stop working (unix seconds).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IceServerGrant {
    pub ice_servers: Vec<IceServer>,
    pub expires_at: u64,
}

/// One seat of a datagram pair, as the kernel asks the host to mint it (`WorkspaceTurn::DatagramPair`,
/// citadel_workspace_types::datagram_pair). The two members are ordered here and nowhere else, by
/// their bytes, so the host never compares account ids; `seat` is the requester's, 0 for `first`.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct DatagramPairAsk {
    pub member_id: String,
    pub first: String,
    pub second: String,
    pub seat: u8,
    pub nonce: String,
    pub relay_id: Option<String>,
}

/// The host minted nothing, and why, in words fit to show the member.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IceServersUnavailable(pub String);

/// The host capability that mints relay credentials.
#[async_trait::async_trait]
pub trait IceServerSource: Send + Sync {
    async fn mint(&self, member: &IceServerMember)
        -> Result<IceServerGrant, IceServersUnavailable>;

    /// The relay whose WebTransport edge this member should measure (and, once reattach v3
    /// exists, move onto), chosen by the host from its relay inventory by health and load.
    /// `None` when no relay offers it now. Required: a host states it has none.
    async fn web_transport_route(
        &self,
        member: &IceServerMember,
    ) -> Option<citadel_workspace_types::web_transport_route::WebTransportRoute>;

    /// One seat of a datagram pair, behind the host's relay allowance and rate limit; the kernel
    /// has already checked both members. Required: a host that has none says so.
    async fn datagram_pair(
        &self,
        ask: &DatagramPairAsk,
    ) -> Result<citadel_workspace_types::datagram_pair::DatagramPairGrant, IceServersUnavailable>;
}

/// The capability as the kernel holds it: absent unless the host passed one.
pub type IceServerSourceHandle = Option<Arc<dyn IceServerSource>>;

/// Whether an account holding `role` in the workspace may have relay servers: a role that may
/// send messages. A Guest reads; relaying media is not reading. `None` is a removed account, a
/// non-member, or one whose role no longer exists, and all are refused.
pub fn may_have_ice_servers(role: Option<&RoleDefinition>) -> bool {
    role.is_some_and(|role| role.grants(Permission::SendMessages))
}

/// Said to a Guest, a removed account or a non-member. `IceServersUnavailable`, not `Error`: the
/// UI shows every `Error` as a failed operation, and a guest connecting peer-to-peer without a
/// relay has not failed at anything. It is still a refusal: nothing is minted.
pub(crate) const REFUSED: &str = "relay servers are not available for your role";
/// An admin set one of the workspace's own TURN servers to be the only relays used
/// (`workspace_turn`): Citadel's are not minted, and members' agents race the workspace's.
pub(crate) const ONLY_OURS: &str = "this workspace relays only through its own TURN servers";
pub(crate) const NOT_CONFIGURED: &str = "this workspace server has no relay servers to offer";

/// The answer, once eligibility is known.
pub async fn answer(
    source: &IceServerSourceHandle,
    eligible: bool,
    user_id: &str,
) -> WorkspaceProtocolResponse {
    if !eligible {
        return WorkspaceProtocolResponse::IceServersUnavailable {
            reason: REFUSED.to_string(),
        };
    }
    let Some(source) = source else {
        return WorkspaceProtocolResponse::IceServersUnavailable {
            reason: NOT_CONFIGURED.to_string(),
        };
    };
    let member = IceServerMember {
        user_id: user_id.to_string(),
    };
    match source.mint(&member).await {
        Ok(grant) => WorkspaceProtocolResponse::IceServers {
            ice_servers: grant.ice_servers,
            expires_at: grant.expires_at,
        },
        Err(IceServersUnavailable(reason)) => {
            WorkspaceProtocolResponse::IceServersUnavailable { reason }
        }
    }
}
