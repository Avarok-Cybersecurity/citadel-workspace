//! Points where a test can hold the agent, to force an ordering the network produces only
//! sometimes. Compiled only with the `test-seams` feature, which only the test crate's
//! dependency turns on: a shipped agent has neither the hooks nor the field that holds them.

use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_proto::prelude::NegotiationLane;
use citadel_sdk::prelude::{P2pPathStatus, Ratchet};
use futures::future::BoxFuture;
use futures::FutureExt;
use std::sync::Arc;
use tokio::sync::watch;

/// Whether session `cid`'s protocol holds a live connection to `peer_cid`: what the SDK knows,
/// which the agent's own records learn of later.
pub type InProtocol = Arc<dyn Fn(u64, u64) -> BoxFuture<'static, bool> + Send + Sync>;

/// Held by a dial (`requests/peer/dial.rs`) after its boundary check found no connection to
/// the peer, and before its PeerConnect is posted.
pub trait DialSeam: Send + Sync + 'static {
    fn before_post(
        &self,
        cid: u64,
        peer_cid: u64,
        in_protocol: InProtocol,
    ) -> BoxFuture<'static, ()>;

    /// Held by a dial that connected, after its connection is set up and before its
    /// `PeerConnectSuccess` leaves `dial`; `path` follows the connection's path.
    fn before_answer(
        &self,
        cid: u64,
        peer_cid: u64,
        path: watch::Receiver<P2pPathStatus>,
    ) -> BoxFuture<'static, ()>;
}

#[derive(Clone, Default)]
pub(crate) struct Seams {
    dial: Option<Arc<dyn DialSeam>>,
    #[cfg(feature = "vpn")]
    vpn_helper: Option<std::path::PathBuf>,
    #[cfg(feature = "vpn")]
    recorded_machine: bool,
}

#[cfg(feature = "vpn")]
impl Seams {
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

#[cfg(all(feature = "vpn", unix))]
struct NoneToKeep;

#[cfg(all(feature = "vpn", unix))]
impl crate::kernel::vpn::own_connections::OwnConnections for NoneToKeep {
    fn keep_outside(&self) -> Result<(), String> {
        Ok(())
    }
    fn tunnel_refused(&self) {}
    fn blocked(&self, _left: Option<std::time::Duration>) {}
    fn let_go(&self) {}
}

impl Seams {
    pub(crate) async fn before_dial_post<T: IOInterface + Sync, R: Ratchet>(
        &self,
        this: &CitadelWorkspaceService<T, R>,
        cid: u64,
        peer_cid: u64,
    ) {
        let Some(seam) = &self.dial else {
            return;
        };
        let service = this.clone();
        let in_protocol: InProtocol = Arc::new(move |cid, peer_cid| {
            let service = service.clone();
            async move {
                service
                    .client_or_peer_in_protocol(cid, Some(peer_cid))
                    .await
                    .unwrap_or(false)
            }
            .boxed()
        });
        seam.before_post(cid, peer_cid, in_protocol).await;
    }
}

impl Seams {
    pub(crate) async fn before_dial_answer(
        &self,
        cid: u64,
        peer_cid: u64,
        path: watch::Receiver<P2pPathStatus>,
    ) {
        if let Some(seam) = &self.dial {
            seam.before_answer(cid, peer_cid, path).await;
        }
    }
}

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// The lane session `cid`'s client-server link said its Hello on (kernel/negotiation.rs).
    pub fn server_lane_of(&self, cid: u64) -> Option<NegotiationLane<R>> {
        let sessions = self.server_connection_map.read();
        sessions.get(&cid)?.hellos.server_lane().cloned()
    }

    /// The path policy session `cid` holds from its server (kernel/datagram_pair_io).
    pub fn server_policy_of(&self, cid: u64) -> Option<citadel_sdk::prelude::PathPolicy> {
        let sessions = self.server_connection_map.read();
        sessions.get(&cid)?.server_policy.clone()
    }

    /// Forgets session `cid`'s policy, as a link from before any policy would have left it.
    pub fn forget_server_policy(&self, cid: u64) {
        if let Some(conn) = self.server_connection_map.write().get_mut(&cid) {
            conn.server_policy = None;
        }
    }

    /// Whether session `cid`'s channel with `peer_cid` holds an up datagram pair.
    pub fn pair_up_of(&self, cid: u64, peer_cid: u64) -> bool {
        let sessions = self.server_connection_map.read();
        sessions
            .get(&cid)
            .is_some_and(|conn| conn.hellos.pair_up(peer_cid))
    }

    /// The lane session `cid`'s channel with `peer_cid` said its Hello on.
    pub fn peer_lane_of(&self, cid: u64, peer_cid: u64) -> Option<NegotiationLane<R>> {
        let sessions = self.server_connection_map.read();
        sessions.get(&cid)?.hellos.peer_lane(peer_cid).cloned()
    }
}

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Hold every dial at `seam` before it is posted.
    pub fn with_dial_seam(mut self, seam: Arc<dyn DialSeam>) -> Self {
        self.seams.dial = Some(seam);
        self
    }
}

#[cfg(feature = "vpn")]
impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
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

    /// The VPN datagrams waiting for a tunnel on session `cid`'s connection to `peer_cid`
    /// (kernel/vpn/taps.rs), taken as a tunnel takes them.
    pub fn take_vpn_datagrams_of(
        &self,
        cid: u64,
        peer_cid: u64,
    ) -> Option<(
        citadel_sdk::vpn::VpnPacketSource,
        citadel_sdk::vpn::VpnPacketSink,
    )> {
        let sessions = self.server_connection_map.read();
        let taken = sessions.get(&cid)?.vpn_taps.lock().follow(peer_cid);
        taken.and_then(|((source, sink), _newer)| Some((source.into_source()?, sink)))
    }
}

#[cfg(feature = "vpn")]
use citadel_internal_service_types::vpn::{VpnServerChoice, VpnSettings};
#[cfg(feature = "vpn")]
use citadel_sdk::prelude::NodeRemote;

#[cfg(feature = "vpn")]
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
        let settings = VpnSettings {
            enabled: true,
            server: VpnServerChoice::WorkspaceServer { cid: server },
            block_when_dropped,
            ..VpnSettings::unchosen()
        };
        let this = self.with_remote_of(cid);
        crate::kernel::vpn::drive::set(&this, cid, &settings, Some(server), false).await;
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

    /// Whether account `cid`'s tunnel says the helper blocks, and when that ends.
    pub fn vpn_block_of(&self, cid: u64) -> Option<(Option<bool>, Option<u64>)> {
        let status = crate::kernel::vpn::drive::tunnel_status(self, cid)?;
        Some((status.blocking, status.block_ends_utc_ms))
    }

    /// Account `cid`'s tunnel up and then down with the kill switch on, over a helper that does
    /// what it is asked: no machine and no exit are needed to see what a lost session leaves.
    pub async fn block_with_a_vpn_tunnel(&self, cid: u64) {
        crate::kernel::vpn::tunnel::seam::block(self, cid).await;
    }
}
