//! What a VPN server states of connection records, as an admin's card reads it.

use citadel_sdk::vpn::citadel_vpn::{Records, RecordsChoice, ServerOffer};
use citadel_workspace_types::workspace_vpn::VpnServerRecords;
use citadel_workspace_types::workspace_vpn_records::VpnServerKeeps;

pub(super) fn states(offer: &ServerOffer) -> VpnServerKeeps {
    let by_default = match offer.records.outcome(RecordsChoice::ServerSetting) {
        Records::Counts => VpnServerRecords::Counts,
        Records::Connections { days } => VpnServerRecords::Connections { days },
    };
    VpnServerKeeps {
        by_default,
        days: offer.records.days,
        // A node does not say whether it follows; this server knows it of its own exit.
        follows_workspace: false,
        cannot_write: None,
    }
}
