//! Whom the unattended account accepts as peers and its exit serves (07 §7.10): the file's names,
//! or every member, each only while the workspace server's word on it is yes.

use citadel_internal_service_types::InternalServiceRequest;
use citadel_sdk::prelude::SessionSecuritySettings;
use citadel_sdk::vpn::citadel_vpn::{Audience, Standing};
use tokio::sync::mpsc::UnboundedSender;

use super::answer::{reply, Acceptance, Asked};
use crate::kernel::vpn::standings::{OfferedTo, Standings};

pub(super) enum Who {
    Named(Acceptance),
    Workspace,
}

impl Who {
    pub(super) fn audience(&self) -> Audience {
        match self {
            Self::Named(_) => Audience::Named,
            Self::Workspace => Audience::Workspace,
        }
    }

    pub(super) fn offered(&self) -> OfferedTo {
        match self {
            Self::Named(accepted) => OfferedTo::Chosen(accepted.cids().clone()),
            Self::Workspace => OfferedTo::Workspace,
        }
    }
}

/// Answers `peer`'s ask once the server's word on it has come, or the wait is over: accepted only
/// on a yes.
pub(super) fn decide_later(
    standings: Standings,
    what: Asked,
    (me, peer): (u64, u64),
    settings: SessionSecuritySettings,
    decided: UnboundedSender<InternalServiceRequest>,
) {
    drop(crate::rt::spawn(async move {
        let yes = standings.on_arrival(peer).await == Standing::Served;
        log::info!(target: "citadel", "[VPN] unattended: {peer} asked {what:?}; accepted: {yes}");
        let _ = decided.send(reply(what, me, peer, yes, settings));
    }));
}
