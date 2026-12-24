//! `DatagramPair`: one seat of a datagram pair on a relay's WebTransport edge for a member's agent
//! (citadel_workspace_types::datagram_pair). Both members must pass the gate relay credentials pass
//! (`may_have_ice_servers`), and "only ours" refuses it as it refuses Citadel's TURN relays. The
//! kernel orders the two and seats the requester; the host mints.

use super::{only_ours, Failure};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::ice_servers::{
    may_have_ice_servers, DatagramPairAsk, IceServersUnavailable, NOT_CONFIGURED, ONLY_OURS,
};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::datagram_pair::is_datagram_pair_nonce;
use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnRefusal as Refusal, WorkspaceTurnResponse,
};

/// One answer for a requester or a peer that may not relay: it never says which of the two.
pub(crate) const NOT_BETWEEN_THESE: &str = "a relay pair is not available between these members";
pub(crate) const ITSELF: &str = "a relay pair is between two different members";
pub(crate) const BAD_NONCE: &str = "a relay pair's nonce is 32 lowercase hex digits";

/// The request's one question, as the host is asked it: `requester` and `peer` in byte order.
pub fn ask_for(
    requester: &str,
    peer: &str,
    nonce: &str,
    relay_id: Option<&str>,
) -> DatagramPairAsk {
    let (first, second, seat) = if requester.as_bytes() < peer.as_bytes() {
        (requester, peer, 0)
    } else {
        (peer, requester, 1)
    };
    DatagramPairAsk {
        member_id: requester.to_string(),
        first: first.to_string(),
        second: second.to_string(),
        seat,
        nonce: nonce.to_string(),
        relay_id: relay_id.map(str::to_string),
    }
}

/// The request with `tag`, its `peer`, `nonce` and `relay_id`.
pub(crate) struct PairRequest<'a> {
    pub tag: u64,
    pub peer: &'a str,
    pub nonce: &'a str,
    pub relay_id: Option<&'a str>,
}

pub(crate) async fn answer<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: PairRequest<'_>,
) -> Result<WorkspaceTurnResponse, NetworkError> {
    let tag = request.tag;
    let none = |(refusal, reason): Failure| WorkspaceTurnResponse::DatagramPair {
        tag,
        grant: None,
        reason: Some(reason),
        refusal: Some(refusal),
    };
    if actor == request.peer {
        return Ok(none((Refusal::Invalid, ITSELF.into())));
    }
    if !is_datagram_pair_nonce(request.nonce) {
        return Ok(none((Refusal::Invalid, BAD_NONCE.into())));
    }
    for member in [actor, request.peer] {
        let role = kernel
            .workspace_role_of(member)
            .await
            .map_err(NetworkError::msg)?;
        if !may_have_ice_servers(role.as_ref()) {
            return Ok(none((Refusal::NotForYourRole, NOT_BETWEEN_THESE.into())));
        }
    }
    if only_ours(kernel).await? {
        return Ok(none((Refusal::NoneConfigured, ONLY_OURS.into())));
    }
    let Some(source) = kernel.ice_server_source() else {
        return Ok(none((Refusal::NoneConfigured, NOT_CONFIGURED.into())));
    };
    let ask = ask_for(actor, request.peer, request.nonce, request.relay_id);
    Ok(match source.datagram_pair(&ask).await {
        Ok(grant) => WorkspaceTurnResponse::DatagramPair {
            tag,
            grant: Some(grant),
            reason: None,
            refusal: None,
        },
        Err(IceServersUnavailable(reason)) => none((Refusal::NoneConfigured, reason)),
    })
}

#[cfg(test)]
mod tests {
    use super::ask_for;

    #[test]
    fn the_requester_is_seated_by_byte_order_whichever_end_asks() {
        let a = ask_for("bob", "alice", "n", None);
        let b = ask_for("alice", "bob", "n", Some("turn1"));
        assert_eq!(
            (a.first.as_str(), a.second.as_str(), a.seat),
            ("alice", "bob", 1)
        );
        assert_eq!(
            (b.first.as_str(), b.second.as_str(), b.seat),
            ("alice", "bob", 0)
        );
        // Not UTF-16 order: U+FF61 is EF BD A1, U+1F600 is F0 9F 98 80.
        let c = ask_for("\u{1F600}", "\u{FF61}", "n", None);
        assert_eq!((c.first.as_str(), c.seat), ("\u{FF61}", 1));
    }
}
