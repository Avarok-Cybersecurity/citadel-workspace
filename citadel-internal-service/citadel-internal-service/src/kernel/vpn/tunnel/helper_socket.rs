//! The helper behind its socket (06 §6.1): a plan goes over, the device it opens comes back as a
//! descriptor, and the agent adopts it. Unix only: Windows' helper is phase 2.

use citadel_sdk::vpn::citadel_vpn::Plan;
use citadel_sdk::vpn::os::{get_from_os, DeviceSource, Offload, OsPackets, Performance};
use citadel_vpn_helper_client::wire::Workspace;
use citadel_vpn_helper_client::{Applied, HelperClient, HelperError, Refusal};
use std::net::IpAddr;
use std::path::PathBuf;
use std::time::Duration;

use super::core::TurnedOnBy;
use super::machine::unix_ms;
use super::ports::{addresses, device_mtu, Device, Helper, HelperFailure, InPlace, News};
use crate::kernel::vpn::own_connections::{as_the_helper_counts, OwnConnections};

#[path = "helper_news.rs"]
mod news;

/// One greeted connection to the helper, opened at the first call and kept while it has something
/// of this tunnel in force: closing it without a stop is what the helper's hold is for.
pub(crate) struct HelperSocket {
    pub(crate) socket: PathBuf,
    pub(crate) deadline: Duration,
    pub(crate) profile: Performance,
    client: Option<HelperClient>,
    own: Box<dyn OwnConnections>,
    /// The helper may have a plan of this tunnel's in force: it was not heard to stop.
    applied: bool,
    /// What it said by itself, not told yet.
    said: Option<News>,
    /// The plan this tunnel runs on, as the helper was told it, and the next one's number.
    tunnel: Option<u64>,
    next_tunnel: u64,
    /// The end that was told of and is not yet said to be known.
    end: Option<u64>,
    turned_on_by: TurnedOnBy,
    /// By the computer's clock, as the helper counts the age of an end.
    turned_on_ms: u64,
}

impl HelperSocket {
    pub(crate) fn new(
        socket: PathBuf,
        deadline: Duration,
        profile: Performance,
        own: Box<dyn OwnConnections>,
        turned_on_by: TurnedOnBy,
    ) -> Self {
        Self {
            socket,
            deadline,
            profile,
            client: None,
            own,
            applied: false,
            said: None,
            tunnel: None,
            next_tunnel: uuid::Uuid::new_v4().as_u64_pair().1,
            end: None,
            turned_on_by,
            turned_on_ms: unix_ms(),
        }
    }

    fn client(&mut self) -> Result<&mut HelperClient, HelperFailure> {
        let client = match self.client.take() {
            Some(open) => open,
            None => {
                let new = HelperClient::connect(&self.socket, self.deadline)
                    .map_err(|why| HelperFailure::NotReached(format!("{why:?}")))?;
                if let Some(end) = new.ended().filter(|end| self.concerns(end)) {
                    self.hear(end);
                }
                new
            }
        };
        Ok(self.client.insert(client))
    }

    fn apply_plan(
        &mut self,
        plan: &Plan,
        carriers: Vec<IpAddr>,
        hold: Duration,
    ) -> Result<Applied, HelperFailure> {
        let tunnel = self.next_tunnel;
        self.next_tunnel = tunnel.wrapping_add(1);
        let applied = self.client()?.apply(tunnel, plan, carriers, hold);
        if matches!(applied, Ok(_) | Err(HelperError::NoDevice)) {
            self.tunnel = Some(tunnel);
        }
        applied.map_err(|why| self.failed(why))
    }

    fn in_place(
        &mut self,
        answer: Result<Option<Duration>, HelperError>,
    ) -> Result<InPlace, HelperFailure> {
        match answer {
            Ok(left) => {
                self.applied = true;
                Ok(InPlace::Rules { left })
            }
            Err(HelperError::Refused(Refusal::NothingToHold)) => {
                self.nothing_left();
                Ok(InPlace::Nothing)
            }
            Err(why) => Err(self.failed(why)),
        }
    }

    /// What `why` says of a call on the open connection, which is let go unless it answered.
    fn failed(&mut self, why: HelperError) -> HelperFailure {
        let said = format!("{why:?}");
        match why {
            HelperError::Refused(_) | HelperError::RecoveryFailed { .. } => {
                HelperFailure::Refused(said)
            }
            HelperError::NoDevice => HelperFailure::NoDevice(said),
            HelperError::Unreachable(_)
            | HelperError::NeedsUpdate { .. }
            | HelperError::Unexpected(_) => {
                // Sent just before it closed: a turn-off that came from elsewhere.
                self.read_news();
                self.client = None;
                HelperFailure::Gone(said)
            }
        }
    }
}

/// Whether the helper may have the plan's rules in force, by what it `answered`.
fn may_be_in_force(answered: &Result<Applied, HelperFailure>) -> bool {
    match answered {
        Ok(_) | Err(HelperFailure::NoDevice(_) | HelperFailure::Gone(_)) => true,
        Err(HelperFailure::Refused(_) | HelperFailure::NotReached(_)) => false,
    }
}

impl Helper for HelperSocket {
    fn apply(
        &mut self,
        plan: &Plan,
        carriers: Vec<IpAddr>,
        hold_limit_secs: u32,
    ) -> Result<Device, HelperFailure> {
        let mtu = device_mtu(plan)
            .ok_or_else(|| HelperFailure::Refused("the plan opens no device".into()))?;
        let hold = Duration::from_secs(u64::from(hold_limit_secs));
        // First: with no helper reached nothing of the agent's own changed.
        self.client()?;
        self.news_first()?;
        self.own.keep_outside().map_err(HelperFailure::Refused)?;
        let applied = self.apply_plan(plan, carriers, hold);
        self.applied |= may_be_in_force(&applied);
        if !self.applied {
            self.own.tunnel_refused();
        }
        let applied = applied?;
        self.own.is_up(&applied.device, addresses(plan));
        let (source, sink, guard) = get_from_os(OsPackets {
            device: DeviceSource::Adopt(applied.fd),
            mtu,
            profile: self.profile,
            offload: Offload::Off,
        })
        .map_err(|e| HelperFailure::NoDevice(format!("adopting {}: {e}", applied.device)))?;
        Ok(Device {
            source: Box::new(source),
            sink: Box::new(sink),
            held: Box::new(guard),
        })
    }

    fn hold(&mut self, workspace: Workspace) -> Result<InPlace, HelperFailure> {
        self.client()?;
        self.news_first()?;
        let held = self.client()?.hold(workspace);
        if let Ok(left) = &held {
            self.own.blocked(left.map(as_the_helper_counts));
        }
        self.in_place(held)
    }

    fn alive(&mut self, workspace: Workspace) -> Result<InPlace, HelperFailure> {
        let Some(client) = &mut self.client else {
            return Err(HelperFailure::NotReached("no connection is open".into()));
        };
        let heard = client.alive(workspace);
        self.in_place(heard)
    }

    /// Off is off from every version of the helper, and over a connection that died unseen.
    fn stop(&mut self) -> Result<(), HelperFailure> {
        if let Some(client) = self.client.take() {
            match client.stop() {
                Ok(()) => {
                    self.nothing_left();
                    return Ok(());
                }
                Err(why) => {
                    log::warn!(target: "citadel", "[VPN] the helper did not stop: {why:?}; asked again on a new connection")
                }
            }
        }
        // Greeted, it is this agent's word. Without a greeting the helper takes it for the
        // person's, and keeps the VPN off after a restart.
        let greeted =
            HelperClient::connect(&self.socket, self.deadline).and_then(HelperClient::stop);
        greeted
            .or_else(|_| HelperClient::stop_any_version(&self.socket, self.deadline))
            .map_err(|why| HelperFailure::NotReached(format!("{why:?}")))?;
        self.nothing_left();
        Ok(())
    }

    fn turned_on(&mut self, at_ms: u64) {
        self.turned_on_ms = at_ms;
    }

    fn end_heard(&mut self) -> Result<(), HelperFailure> {
        let Some(tunnel) = self.end.take() else {
            return Ok(());
        };
        let heard = self.client()?.end_heard(tunnel);
        // Hearing it from the greeting again is not news.
        (self.said, self.end) = (None, None);
        if !self.applied {
            self.client = None;
        }
        heard.map_err(|why| self.failed(why))
    }

    fn news(&mut self) -> Option<News> {
        self.read_news();
        if let Some(said) = self.said.take() {
            return Some(said);
        }
        self.client.take_if(|client| !client.is_open())?;
        Some(News::Gone)
    }
}

#[cfg(test)]
#[path = "helper_socket_tests.rs"]
mod tests;
