//! What a VPN test asks of the agent: a tunnel over a recorded machine, turned on and off as its
//! page does, and what it says of itself.

use super::Seams;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::{
    VpnAction, VpnOfferedServer, VpnServerChoice, VpnSettings,
};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::{NodeRemote, Ratchet};
use uuid::Uuid;

impl Seams {
    pub(crate) fn vpn_line(&self) -> Option<Box<dyn citadel_sdk::vpn::ExitEgress>> {
        self.vpn_line.as_ref().map(|open| open())
    }

    pub(crate) fn vpn_slept(&self) -> std::time::Duration {
        *self.vpn_slept.lock()
    }

    pub(crate) fn vpn_helper(&self) -> Option<std::path::PathBuf> {
        self.vpn_helper.clone()
    }

    /// Nothing is kept apart beside a recorded machine: no route on this computer changes, and
    /// the agents of a test reach each other over loopback.
    #[cfg(unix)]
    pub(crate) fn own_connections(
        &self,
    ) -> Option<Box<dyn crate::kernel::vpn::own_connections::OwnConnections>> {
        self.recorded_machine.then(|| Box::new(NoneToKeep) as _)
    }
}

#[cfg(unix)]
struct NoneToKeep;

#[cfg(unix)]
impl crate::kernel::vpn::own_connections::OwnConnections for NoneToKeep {
    fn keep_outside(&self) -> Result<(), String> {
        Ok(())
    }
    fn is_up(&self, _device: &str, _addresses: Vec<std::net::IpAddr>) {}
    fn tunnel_refused(&self) {}
    fn blocked(&self) {}
    fn let_go(&self) {}
}

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// This computer can lend its line, by what `open` gives: the helper that sets a real one up
    /// needs root.
    pub fn with_vpn_line(
        mut self,
        open: impl Fn() -> Box<dyn citadel_sdk::vpn::ExitEgress> + Send + Sync + 'static,
    ) -> Self {
        self.seams.vpn_line = Some(std::sync::Arc::new(open));
        self
    }

    /// This computer slept for `lasts`, by the clock that goes on meanwhile.
    pub fn vpn_sleeps(&self, lasts: std::time::Duration) {
        *self.seams.vpn_slept.lock() += lasts;
    }

    /// The helper a person's tunnel uses listens at `socket`: the system's own path belongs to
    /// the machine the test runs on.
    pub fn with_vpn_helper(mut self, socket: std::path::PathBuf) -> Self {
        self.seams.vpn_helper = Some(socket);
        self.with_recorded_machine()
    }

    /// The helper this agent's tunnel uses changes a recorded machine, not this computer.
    pub fn with_recorded_machine(mut self) -> Self {
        self.seams.recorded_machine = true;
        self
    }

    /// The VPN datagrams waiting on session `cid`'s connection to `server`, as a tunnel takes them.
    pub fn take_vpn_datagrams_of(
        &self,
        cid: u64,
        server: u64,
    ) -> Option<(
        citadel_sdk::vpn::VpnPacketSource,
        citadel_sdk::vpn::VpnPacketSink,
    )> {
        let sessions = self.server_connection_map.read();
        let end = crate::kernel::vpn::other_end::OtherEnd::of(server);
        let taken = sessions.get(&cid)?.vpn_taps.lock().follow(end);
        taken.and_then(|((source, sink), _newer)| Some((source.into_source()?, sink)))
    }
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// The state session `cid`'s tunnel reports, while one runs.
    pub fn vpn_tunnel_state_of(
        &self,
        cid: u64,
    ) -> Option<citadel_internal_service_types::vpn::VpnState> {
        crate::kernel::vpn::drive::tunnel_status(self, cid).map(|status| status.state)
    }

    /// This service with the remote its node gave the kernel, which the test's own copy was made
    /// before.
    fn with_remote_of(&self, cid: u64) -> Self {
        let mut this = self.clone();
        let sessions = self.server_connection_map.read();
        let conn = sessions.get(&cid).expect("signed in");
        this.remote = Some(NodeRemote::clone(&conn.client_server_remote));
        drop(sessions);
        this
    }

    /// Session `cid`'s VPN turned on with the workspace's server `server`, as its page does once
    /// the person agreed to it.
    pub async fn turn_vpn_on(&self, cid: u64, server: u64, block_when_dropped: bool) {
        let choice = VpnServerChoice::WorkspaceServer { cid: server };
        self.turn_vpn_on_with(cid, choice, block_when_dropped).await;
    }

    /// As [`Self::turn_vpn_on`], with a person's exit.
    pub async fn turn_vpn_on_through_person(&self, cid: u64, person: u64) {
        self.agree_to_person(cid, person).await;
        let choice = VpnServerChoice::Person { cid: person };
        self.turn_vpn_on_with(cid, choice, false).await;
    }

    /// Account `cid` is registered with `person` and connected to them, as contacts are.
    pub async fn connect_to_person(&self, cid: u64, person: u64) {
        let this = self.with_remote_of(cid);
        this.supervise(cid);
        crate::kernel::vpn::meet::introduce(&this, cid, person)
            .await
            .expect("registered with the person");
        crate::kernel::vpn::meet::want(&this, cid, person);
    }

    /// Account `cid` asks its workspace server to confirm it to `person`, as its tunnel through them
    /// does, for a test that holds the tunnel's ends itself.
    pub fn confirmed_to_person(&self, cid: u64, person: u64) {
        crate::kernel::vpn::confirm_me::ask(self, cid, Some(person));
    }

    /// Account `cid` agrees to `person`'s server as soon as it is offered it, as its page asks.
    async fn agree_to_person(&self, cid: u64, person: u64) {
        let request_id = Uuid::new_v4();
        let agree = |row: &VpnOfferedServer| InternalServiceRequest::VpnAct {
            request_id,
            cid,
            action: VpnAction::AgreePerson {
                cid: person,
                identity: row.identity.clone().expect("a person's row"),
                records: row.records,
            },
        };
        loop {
            let get = InternalServiceRequest::GetVpnSettings { request_id, cid };
            let InternalServiceResponse::VpnSettings(view) = self.vpn_answer(cid, get).await else {
                panic!("no view of the VPN");
            };
            if let Some(row) = view.offered.iter().find(|row| row.cid == person) {
                let agreed = self.vpn_answer(cid, agree(row)).await;
                if matches!(agreed, InternalServiceResponse::VpnSettings(_)) {
                    return;
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    }

    /// What the agent answers a window of account `cid` that asks `request` about its VPN.
    pub async fn vpn_answer(
        &self,
        cid: u64,
        request: InternalServiceRequest,
    ) -> InternalServiceResponse {
        let this = self.with_remote_of(cid);
        crate::kernel::requests::vpn_answer(&this, request).await
    }

    /// What the agent answers a window of account `cid` that asks `request` about lending its line.
    pub async fn vpn_offer_answer(
        &self,
        cid: u64,
        request: InternalServiceRequest,
    ) -> InternalServiceResponse {
        let this = self.with_remote_of(cid);
        crate::kernel::requests::vpn_offer_answer(&this, Uuid::new_v4(), request).await
    }

    async fn turn_vpn_on_with(&self, cid: u64, choice: VpnServerChoice, block_when_dropped: bool) {
        let server = match &choice {
            VpnServerChoice::WorkspaceServer { cid } | VpnServerChoice::Person { cid } => {
                Some(*cid)
            }
            VpnServerChoice::Automatic => None,
        };
        let settings = VpnSettings {
            enabled: true,
            server: choice,
            block_when_dropped,
            ..VpnSettings::unchosen()
        };
        let this = self.with_remote_of(cid);
        crate::kernel::vpn::drive::set(&this, cid, &settings, server, false).await;
    }

    /// Session `cid`'s VPN turned off, as its page does.
    pub async fn turn_vpn_off(&self, cid: u64) {
        let off = VpnSettings {
            enabled: false,
            ..VpnSettings::unchosen()
        };
        let this = self.with_remote_of(cid);
        crate::kernel::vpn::drive::set(&this, cid, &off, None, false).await;
    }

    /// Session `cid`'s VPN turned off, then on again with the same settings, `times` in a row, as
    /// its page does.
    pub async fn turn_vpn_off_and_on(&self, cid: u64, times: usize) {
        use crate::kernel::vpn::drive;
        let this = self.with_remote_of(cid);
        let (settings, server) = {
            let tunnels = self.vpn_tunnels.lock();
            let tunnel = tunnels.get(&cid).expect("a tunnel runs");
            let server = tunnel.status.borrow().server;
            (tunnel.settings.clone(), server)
        };
        for enabled in [false, true].repeat(times) {
            let settings = VpnSettings {
                enabled,
                ..settings.clone()
            };
            drive::set(&this, cid, &settings, server, false).await;
        }
    }

    /// Session `cid`'s tunnel paused for `seconds`, as its page asks.
    pub fn pause_vpn_tunnel(&self, cid: u64, seconds: u32) {
        let pause = crate::kernel::vpn::tunnel::ask::Ask::Pause { seconds };
        crate::kernel::vpn::drive::ask_of(self, cid, pause);
    }

    /// Whether account `cid`'s tunnel says the helper blocks.
    pub fn vpn_block_of(&self, cid: u64) -> Option<Option<bool>> {
        crate::kernel::vpn::drive::tunnel_status(self, cid).map(|status| status.blocking)
    }

    /// Account `cid`'s tunnel up and then down with the kill switch on, over a helper that does
    /// what it is asked: no machine and no exit are needed to see what a lost session leaves.
    pub async fn block_with_a_vpn_tunnel(&self, cid: u64) {
        crate::kernel::vpn::tunnel::seam::block(self, cid).await;
    }
}
