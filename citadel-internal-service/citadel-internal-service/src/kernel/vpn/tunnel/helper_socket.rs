//! The helper behind its socket (06 §6.1): a plan goes over, the device it opens comes back as a
//! descriptor, and the agent adopts it. Unix only: Windows' helper is phase 2.

use citadel_sdk::vpn::citadel_vpn::{Plan, Step};
use citadel_sdk::vpn::os::{get_from_os, DeviceSource, Offload, OsPackets, Performance};
use citadel_vpn_helper_client::HelperClient;
use std::net::IpAddr;
use std::path::PathBuf;
use std::time::Duration;

use super::ports::{Device, Helper};
use crate::kernel::vpn::own_connections::OwnConnections;

/// One greeted connection to the helper, opened at the first plan and kept while the tunnel
/// is: closing it without a stop is what the helper's hold is for.
pub(crate) struct HelperSocket {
    pub(crate) socket: PathBuf,
    pub(crate) deadline: Duration,
    pub(crate) profile: Performance,
    client: Option<HelperClient>,
    own: Box<dyn OwnConnections>,
    /// The helper has carried out a plan of this tunnel's that is not stopped.
    applied: bool,
}

impl HelperSocket {
    pub(crate) fn new(
        socket: PathBuf,
        deadline: Duration,
        profile: Performance,
        own: Box<dyn OwnConnections>,
    ) -> Self {
        Self {
            socket,
            deadline,
            profile,
            client: None,
            own,
            applied: false,
        }
    }
}

/// The MTU the plan opens its device at.
fn device_mtu(plan: &Plan) -> Option<u16> {
    plan.steps.iter().find_map(|step| match step {
        Step::OpenDevice { mtu } => Some(*mtu),
        _ => None,
    })
}

impl Helper for HelperSocket {
    fn apply(
        &mut self,
        plan: &Plan,
        carriers: Vec<IpAddr>,
        hold_limit_secs: u32,
    ) -> Result<Device, String> {
        let mtu = device_mtu(plan).ok_or("the plan opens no device")?;
        let client = match &mut self.client {
            Some(client) => client,
            None => self.client.insert(
                HelperClient::connect(&self.socket, self.deadline).map_err(|e| format!("{e:?}"))?,
            ),
        };
        let hold = Duration::from_secs(u64::from(hold_limit_secs));
        self.own.keep_outside()?;
        let applied = client.apply(plan, carriers, hold).map_err(|e| {
            if !self.applied {
                self.own.let_go();
            }
            format!("{e:?}")
        })?;
        self.applied = true;
        let (source, sink, guard) = get_from_os(OsPackets {
            device: DeviceSource::Adopt(applied.fd),
            mtu,
            profile: self.profile,
            offload: Offload::Off,
        })
        .map_err(|e| format!("adopting {}: {e}", applied.device))?;
        Ok(Device {
            source: Box::new(source),
            sink: Box::new(sink),
            held: Box::new(guard),
        })
    }

    fn stop(&mut self) -> Result<(), String> {
        match self.client.take() {
            Some(client) => client.stop().map_err(|e| format!("{e:?}"))?,
            None => return Ok(()),
        }
        self.applied = false;
        self.own.let_go();
        Ok(())
    }
}
