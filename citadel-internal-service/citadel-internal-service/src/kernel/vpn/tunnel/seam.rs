//! A blocking tunnel for the integration tests (`test_seams`): the agent's own shell over a
//! helper that says yes, so no root and no machine take part.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::VpnSettings;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::Plan;
use citadel_vpn_helper_client::wire::Workspace;
use std::net::IpAddr;
use std::time::Duration;

use super::agent_ports::SessionTaps;
use super::ask::Ask;
use super::core::{Tunnel, TurnedOnBy};
use super::handle::{asked_of, TunnelHandle};
use super::machine::Machine;
use super::ports::{Device, Helper, HelperFailure, InPlace, News};
use crate::kernel::vpn::KILL_SWITCH_HOLD_SECS;
use crate::kernel::CitadelWorkspaceService;

struct Yes;

impl Helper for Yes {
    fn apply(&mut self, _: &Plan, _: Vec<IpAddr>, _: u32) -> Result<Device, HelperFailure> {
        Err(HelperFailure::Refused("this one opens no device".into()))
    }
    /// The clock runs from the beginning of the absence, as the real one's does.
    fn hold(&mut self, workspace: Workspace) -> Result<InPlace, HelperFailure> {
        let left = match workspace {
            Workspace::There => None,
            Workspace::Away { for_secs } => Some(KILL_SWITCH_HOLD_SECS.saturating_sub(for_secs)),
        };
        Ok(InPlace::Rules {
            left: left.map(|secs| Duration::from_secs(secs.into())),
        })
    }
    fn alive(&mut self, workspace: Workspace) -> Result<InPlace, HelperFailure> {
        self.hold(workspace)
    }
    fn stop(&mut self) -> Result<(), HelperFailure> {
        Ok(())
    }
    fn turned_on(&mut self, _: u64) {}
    fn end_heard(&mut self) -> Result<(), HelperFailure> {
        Ok(())
    }
    fn news(&mut self) -> Option<News> {
        None
    }
}

/// Returns once the tunnel says that the helper blocks.
pub(crate) async fn block<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let settings = VpnSettings::unchosen();
    let asked = asked_of(&settings).expect("everything through the VPN");
    // As after a restart: the last run's rules are in force.
    let core = Tunnel::new(asked, TurnedOnBy::Person).resumed(true);
    let ends = SessionTaps::new(this.server_connection_map.clone(), cid);
    let around = Machine {
        carriers: Default::default(),
        protection: Default::default(),
        paths: Box::new(super::paths::AccountPaths {
            paths: this.peer_paths.clone(),
            sessions: this.server_connection_map.clone(),
            cid,
        }),
        tell: Box::new(|_| {}),
        save_end: Box::new(|_| Box::pin(std::future::ready(true))),
    };
    let (asks, mut status) = super::shell::start(core, Yes, ends, around);
    let handle = TunnelHandle::new(settings, asks, status.clone(), Default::default());
    handle.ask(Ask::TurnOn { server: 1 });
    this.vpn_tunnels.lock().insert(cid, handle);
    let waits = status.wait_for(|s| s.server == Some(1));
    waits.await.expect("the tunnel runs");
}
