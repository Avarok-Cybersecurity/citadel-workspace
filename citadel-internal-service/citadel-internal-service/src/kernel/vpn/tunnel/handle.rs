//! A session's running tunnel, and what its settings mean to the tunnel: the server, the asks,
//! the client's choices.

use crate::kernel::vpn::ended_notice::Again;
use citadel_internal_service_types::vpn::{
    VpnFailureReason, VpnOfferedServer, VpnProfile, VpnServerChoice, VpnServerSource, VpnSettings,
};
use citadel_sdk::vpn::citadel_vpn::{choose, Choice, ClientChoices, OnAgentGone, Want};
use std::net::IpAddr;
use tokio::sync::{mpsc, watch};

use super::ask::{Ask, TunnelStatus};
use super::core::Asked;
use super::machine::Carriers;

/// An account's tunnel, kept while the agent runs, whatever becomes of its session: a block
/// outlives the session it was for. Dropping it leaves the machine to the helper's hold.
pub(crate) struct TunnelHandle {
    /// The settings it was last asked for.
    pub(crate) settings: VpnSettings,
    asks: mpsc::UnboundedSender<Ask>,
    pub(crate) status: watch::Receiver<TunnelStatus>,
    carriers: Carriers,
    /// Set while the agent, not the person, ends the account's session.
    pub(crate) agent_ends_session: bool,
}

impl TunnelHandle {
    pub(crate) fn new(
        settings: VpnSettings,
        asks: mpsc::UnboundedSender<Ask>,
        status: watch::Receiver<TunnelStatus>,
        carriers: Carriers,
    ) -> Self {
        Self {
            settings,
            asks,
            status,
            carriers,
            agent_ends_session: false,
        }
    }

    /// Whether this tunnel already does what `settings` ask. One that ended by itself does not:
    /// turning the VPN on with the same settings starts it again.
    pub(crate) fn runs_on(&self, settings: &VpnSettings) -> bool {
        self.settings == *settings && self.status.borrow().server.is_some()
    }

    /// What of it keeps the machine's traffic now, if anything does.
    pub(crate) fn keeps_traffic(&self) -> Option<Again> {
        use citadel_internal_service_types::vpn::VpnState;
        let status = self.status.borrow();
        match (status.state, status.blocking) {
            (VpnState::Connected, _) => Some(Again::Tunnel),
            (_, Some(true)) => Some(Again::Block),
            _ => None,
        }
    }

    /// Whether the helper is this tunnel's: it has something of it in force, or is about to.
    pub(crate) fn holds_the_helper(&self) -> bool {
        use citadel_internal_service_types::vpn::VpnState;
        let status = self.status.borrow();
        let turning_off = matches!(status.state, VpnState::TurningOff { .. });
        turning_off || status.server.is_some() || status.blocking != Some(false)
    }

    /// The settings changed. An address its server no longer resolves to is kept until one does:
    /// while the internet is blocked no name is looked up.
    pub(crate) fn change(&mut self, server: u64, settings: VpnSettings, found: Vec<IpAddr>) {
        if !found.is_empty() {
            *self.carriers.lock() = found;
        }
        match asked_of(&settings) {
            Ok(asked) => {
                self.settings = settings;
                self.ask(Ask::Change { server, asked });
            }
            Err(why) => {
                log::error!(target: "citadel", "[VPN] the tunnel is not changed: its settings are refused ({why:?})")
            }
        }
    }

    pub(crate) fn turn_off(&mut self) {
        self.settings.enabled = false;
        self.ask(Ask::TurnOff);
    }

    pub(crate) fn ask(&self, ask: Ask) {
        if let Err(lost) = self.asks.send(ask) {
            log::warn!(target: "citadel", "[VPN] the tunnel had ended: {:?} was not asked", lost.0);
        }
    }
}

/// The server a choice names. `Automatic` names none until the workspace's list picks one.
pub(crate) fn chosen_server(choice: VpnServerChoice) -> Option<u64> {
    match choice {
        VpnServerChoice::WorkspaceServer { cid } | VpnServerChoice::Person { cid } => Some(cid),
        VpnServerChoice::Automatic => None,
    }
}

/// The server `Automatic` names: `citadel_vpn::choose` over the offered rows of the workspace's
/// verified list, in the admin's order. Nothing before the account agreed to the workspace, and
/// never a row added since it agreed (11, threat 3), nor one that would keep records of it that it
/// did not agree to.
pub(crate) fn automatic_server(agreed: bool, offered: &[VpnOfferedServer]) -> Option<u64> {
    if !agreed {
        return None;
    }
    let candidates: Vec<Choice> = offered
        .iter()
        .filter(|row| row.source == VpnServerSource::Workspace && row.records_due.is_none())
        .enumerate()
        .map(|(admin_order, row)| Choice {
            cid: row.cid,
            from_workspace: true,
            admin_order,
            rtt_ms: None,
            new_since_agreed: row.new_since_agreed,
        })
        .collect();
    choose(&candidates, None, None, &[])
}

/// What `settings` ask of the tunnel: the want, the plan's choices and the kill switch.
/// Refused, never narrowed, when a chosen network is not one (the store's rule, `store::send_through`).
pub(crate) fn asked_of(settings: &VpnSettings) -> Result<Asked, VpnFailureReason> {
    let send_through = crate::kernel::vpn::store::send_through(&settings.send_through)?;
    let on_agent_gone = if settings.block_when_dropped {
        OnAgentGone::Hold
    } else {
        OnAgentGone::Restore
    };
    let choices = ClientChoices {
        send_through,
        local_network: settings.local_network,
        on_agent_gone,
        accept_overlap: false,
    };
    Ok(Asked {
        want: Want::Everything,
        choices,
        block_when_dropped: settings.block_when_dropped,
    })
}

#[cfg(unix)]
pub(crate) fn performance(profile: VpnProfile) -> citadel_sdk::vpn::os::Performance {
    use citadel_sdk::vpn::os::Performance;
    match profile {
        VpnProfile::Balanced => Performance::Balanced,
        VpnProfile::MaxThroughput => Performance::MaxThroughput,
    }
}

#[cfg(test)]
#[path = "handle_tests.rs"]
mod tests;
