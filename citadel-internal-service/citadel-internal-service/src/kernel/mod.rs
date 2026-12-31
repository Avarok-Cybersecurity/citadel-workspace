use crate::kernel::ext::IOInterfaceExt;
use crate::kernel::media::{
    media_lane, MediaLaneTx, PeerMediaSession, UdpState, MEDIA_LANE_CAPACITY,
};
pub use crate::kernel::requests::file::os_launcher::{OsLauncher, SystemLauncher};
pub use crate::kernel::requests::file::transfer_root::BrowserTransferRoot;
use crate::kernel::requests::{handle_request, HandledRequestResult};
use crate::kernel::session_route::Clients;
use crate::kernel::session_subscribers::SessionSubscribers;
use crate::tenant_host::TenantHostSuffix;
use citadel_internal_service_connector::connector::{
    InternalServiceConnector, WrappedSink, WrappedStream,
};
use citadel_internal_service_connector::io_interface::in_memory::{
    InMemoryInterface, InMemorySink, InMemoryStream,
};
#[cfg(not(target_arch = "wasm32"))]
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::*;
use citadel_sdk::logging::{error, warn};
use citadel_sdk::prefabs::ClientServerRemote;
use citadel_sdk::prelude::remote_specialization::PeerRemote;
use citadel_sdk::prelude::VirtualTargetType;
use citadel_sdk::prelude::*;
use citadel_user::device_cert::DeviceId;
use futures::{Sink, SinkExt};
use parking_lot::{Mutex, RwLock};
use std::collections::{HashMap, HashSet};
#[cfg(not(target_arch = "wasm32"))]
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::oneshot::Receiver as OneshotReceiver;
use uuid::Uuid;
use web_time::Instant;

pub(crate) mod account_proof;
pub mod apps;
mod apps_io;
pub(crate) mod c2s_reader;
pub(crate) mod control_origin;
pub(crate) mod conversations;
mod conversations_io;
pub(crate) mod credential_fingerprint;
pub(crate) mod ext;
pub(crate) mod group_channels;
pub(crate) mod group_sends;
pub mod handover;
pub(crate) mod held_transfers;
pub mod identity;
pub(crate) mod ilm;
mod inbound_connect;
pub(crate) mod kept_files;
pub(crate) mod kept_messages;
pub mod kept_sessions;
pub(crate) mod link_preview;
mod machine;
pub(crate) mod media;
pub mod multipath;
pub mod operator;
pub(crate) mod peer_path;
pub(crate) mod peer_paths;
pub(crate) mod peer_session_passwords;
pub(crate) mod peer_sync;
pub(crate) mod pending_group_invites;
pub(crate) mod pending_requests;
pub(crate) mod picked_files;
pub(crate) mod pulled_files;
pub(crate) mod pulled_reads;
pub(crate) mod received_files;
pub(crate) mod received_reads;
mod received_record;
pub(crate) mod reconnect;
pub mod record_copies;
pub(crate) mod recovery_domain;
pub(crate) mod relay_drain;
pub(crate) mod reminders;
pub(crate) mod resume;
pub(crate) mod retry_notice;
pub mod supervisor;
pub(crate) mod topology;
pub(crate) mod volunteer;
#[cfg(feature = "vpn")]
pub(crate) mod vpn;

use reconnect::policy::ReconnectPolicy;
pub(crate) mod account_server;
pub(crate) mod attach_tokens;
#[cfg(any(test, target_arch = "wasm32"))]
pub mod browser_records;
#[cfg(any(test, target_arch = "wasm32"))]
mod browser_vault;
pub mod citadel_relays;
#[cfg(not(target_arch = "wasm32"))]
pub(crate) mod datagram_pair_io;
pub mod datagram_pairs;
pub(crate) mod files;
mod hosted_records;
pub mod mailbox_keys;
pub(crate) mod membership;
mod membership_hosting;
pub(crate) mod negotiation;
#[cfg(feature = "vpn")]
pub(crate) mod negotiation_hear;
mod negotiation_says;
pub mod notices;
pub mod p2p_kex;
pub(crate) mod pairing;
pub(crate) mod private_file;
pub(crate) mod requests;
pub(crate) mod responses;
pub(crate) mod revfs_correlation;
pub mod revfs_seed;
pub(crate) mod send_correlation;
pub(crate) mod server_address;
mod server_answers;
pub(crate) mod server_host;
pub mod server_link;
pub(crate) mod session_route;
pub(crate) mod session_subscribers;
pub(crate) mod session_wait;
pub(crate) mod sign_in;
pub(crate) mod staged_uploads;
pub(crate) mod store_keys;
#[cfg(feature = "test-seams")]
pub mod test_seams;
pub(crate) mod tick_updater;
#[cfg(not(target_arch = "wasm32"))]
pub mod updates;
#[cfg(target_arch = "wasm32")]
#[path = "updates_in_page.rs"]
pub mod updates;
#[cfg(not(target_arch = "wasm32"))]
pub mod updates_handoff;
pub mod web_transport;
pub mod workspace_relays;
pub(crate) use tick_updater::spawn_tick_updater;

pub type RatchetType = StackedRatchet;

pub mod cid_scoped_state;

pub struct CitadelWorkspaceService<T, R: Ratchet> {
    pub remote: Option<NodeRemote<R>>,
    /// Session connection map - use .read() for lookups, .write() for insert/remove
    /// CRITICAL: Never hold lock across .await points - use block pattern to extract needed data
    pub server_connection_map: Arc<RwLock<HashMap<u64, Connection<R>>>>,
    /// tx_to_localhost_clients was formerly "tcp_connection_map". Still the same functionality, but more accurately
    /// represents that this map is used for sending messages to localhost clients who COULD be TCP, but NOT necessarily TCP
    /// like websocket clients for browser clients.
    pub tx_to_localhost_clients:
        Arc<RwLock<HashMap<Uuid, UnboundedSender<InternalServiceResponse>>>>,
    /// The bounded, latest-frame lane to each localhost client, for media only.
    ///
    /// Parallel to `tx_to_localhost_clients` rather than replacing it: the two
    /// carry traffic with opposite requirements. Control must arrive, so it
    /// queues without limit; media must be timely, so it is capped and the
    /// oldest frame is evicted when a client falls behind. One queue cannot
    /// honour both, and sharing the unbounded one meant a slow browser
    /// accumulated stale video until the connection ended.
    pub media_lanes: Arc<RwLock<HashMap<Uuid, MediaLaneTx>>>,
    pub orphan_sessions: Arc<RwLock<HashMap<Uuid, bool>>>, // Maps TCP connection ID to orphan mode
    /// Stores pending PeerConnect signals awaiting UI acceptance.
    /// Key is (session_cid, peer_cid), value is the original PeerSignal for responding.
    pub pending_peer_connect_signals: Arc<RwLock<HashMap<(u64, u64), PeerSignal>>>,
    /// Stores pending PeerRegister signals awaiting UI acceptance.
    /// Key is (session_cid, peer_cid), value is the original PostRegister PeerSignal for responding.
    pub pending_peer_registrations: Arc<RwLock<HashMap<(u64, u64), PeerSignal>>>,
    /// Cache for peer usernames received from registration events.
    /// Key is (session_cid, peer_cid), value is the peer's username.
    /// Used as fallback when SDK's get_local_group_mutual_peers returns empty username.
    pub peer_username_cache: Arc<RwLock<HashMap<(u64, u64), String>>>,
    /// Tracks usernames currently being connected to prevent duplicate concurrent connection attempts.
    /// This prevents TOCTOU race conditions where two Connect requests arrive simultaneously.
    pub connecting_usernames: Arc<Mutex<HashSet<String>>>,
    /// How a session its server dropped is brought back (kernel/reconnect).
    pub(crate) reconnect_policy: ReconnectPolicy,
    /// Sessions a reconnect gave up on, until they sign in again (reconnect/signed_out.rs).
    pub(crate) signed_out: reconnect::signed_out::SignedOut,
    /// The ILM the agent hosts for every signed-in account (kernel/ilm).
    pub(crate) ilm_hosts: Arc<ilm::IlmRegistry>,
    /// How the agent keeps each hosted account's links alive (kernel/supervisor); `None`
    /// is a service that does not supervise, and so does not declare `supervises_p2p`.
    pub(crate) supervisor: Option<supervisor::SupervisorPolicy>,
    /// Whether SIGTERM, ctrl-c or an update shut the node down (`with_stop_on_signal`).
    pub(crate) stop_on_signal: bool,
    pub(crate) supervisors: Arc<supervisor::Supervisors>,
    /// The host's word that the network may have changed, for a host with no OS watch
    /// (`with_network_hints`); `None` watches the OS.
    pub(crate) network_hints: Option<supervisor::NetworkHints>,
    /// Each live peer connection's path cell (kernel/peer_paths).
    pub(crate) peer_paths: Arc<peer_paths::PeerPaths>,
    /// The single writer of hosted accounts' conversations (kernel/conversations).
    pub(crate) conversations: Arc<conversations::Engine>,
    /// What each localhost connection's client declared it can do.
    pub(crate) client_capabilities: Arc<RwLock<HashMap<Uuid, ClientCapabilities>>>,
    /// The browser `Origin` each localhost connection's handshake carried (kernel/control_origin).
    pub(crate) control_origins: Arc<control_origin::ControlOrigins>,
    /// Which account each localhost connection has shown it has (kernel/account_proof).
    pub(crate) account_proofs: Arc<account_proof::ledger::AccountProofs>,
    /// Wrong passwords this agent judged without the server (kernel/account_proof/attempts.rs).
    pub(crate) local_attempts: Arc<account_proof::attempts::Attempts>,
    /// Who was lent this agent's account records or gave it some (kernel/record_copies).
    pub(crate) record_copies: Arc<record_copies::Copies>,
    /// Versions of accounts kept beside the ones that run (kernel/handover/set_by.rs).
    pub(crate) set_by: Arc<handover::set_by::SetBy>,
    pub(crate) known_accounts: Arc<handover::known_accounts::KnownAccounts>,
    /// Held by whoever reads the handover manifest to write it back (kernel/handover/sign_out.rs).
    pub(crate) manifest_turn: Arc<tokio::sync::Mutex<()>>,
    pub(crate) dial_turns: Arc<requests::peer::dial_turns::DialTurns>,
    /// Accounts deleted while the installed agent was away (kernel/handover/removals.rs).
    pub(crate) removals: Arc<handover::removals::RemovedAccounts>,
    /// Native notices and the menu-bar app's account rows (kernel/notices).
    pub(crate) notices: Arc<notices::NoticeHub>,
    /// Apps' reminders, fired by the agent with no window open (kernel/reminders).
    pub(crate) reminders: Arc<reminders::Reminders>,
    /// The agent's updater, when the shipped binary configured one (kernel/updates). The
    /// in-page agent has none: the web deploy that serves the page updates it.
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) updates: Arc<updates::UpdatesSlot>,
    /// Security-key challenges waiting for a window's touch (kernel/sign_in/key_relay.rs).
    pub(crate) key_challenges: Arc<sign_in::key_relay::KeyChallenges>,
    /// Where browser uploads are written before they are sent (requests/file/transfer_root.rs).
    pub(crate) browser_transfers: BrowserTransferRoot,
    /// The file a page is moving here from its browser (kernel/kept_files).
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) taking: Arc<kept_files::take::Slot>,
    /// The conversation it is moving here (kernel/kept_messages).
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) gathering: Arc<kept_messages::take::Slot>,
    /// How a received file is opened or shown in the system file manager
    /// (requests/file/os_launcher.rs). The binary states it; there is no default.
    pub(crate) os_launcher: Arc<dyn OsLauncher>,
    /// What every connection this service makes to a workspace server demands of the server's
    /// certificate. The binary states it (each build has one value); there is no default.
    pub(crate) server_certificate: CertVerification,
    /// Whether every localhost connection is known to be this user's own program's, as the
    /// interface it came in by says (`IOInterface::serves_only_its_user`).
    pub(crate) connection_owner_checked: bool,
    /// The domain hosted workspaces live one label under (tenant_host.rs), which a typed
    /// address is classified by. The binary states it; there is no default.
    pub(crate) tenant_hosts: TenantHostSuffix,
    /// Each session's server-operation frames, for its multipath server path
    /// (kernel/multipath/c2s_demux.rs).
    pub(crate) server_frames: Arc<multipath::ServerFrameRoutes>,
    /// Opt-in telemetry uploads, when the shipped binary configured them (telemetry/uplink).
    pub(crate) telemetry: Option<Arc<crate::telemetry::TelemetryUplink>>,
    /// Citadel apps: host egress, `local` storage, the internal-HTTP relay (kernel/apps).
    pub(crate) apps: Arc<apps::AppsHost>,
    /// What reads a linked page for its preview (kernel/link_preview); `None` until the agent
    /// binary configures outbound requests (`with_app_net`), and always in a page.
    pub(crate) link_previews: Option<Arc<dyn link_preview::PreviewLinks>>,
    /// The owner's operator reads (kernel/operator.rs), when the binary holds an operator key.
    pub(crate) operator: Option<Arc<dyn operator::OperatorReads>>,
    /// The computer this agent runs on, read while a page asks (kernel/machine).
    pub(crate) machine: Arc<machine::Machine>,
    /// The portable identity, when the binary configured its ports (kernel/identity).
    pub(crate) identity: Option<Arc<identity::IdentityHost>>,
    /// The workspace's own TURN servers, held per session in memory, when the binary supplied
    /// their encoding (kernel/workspace_relays); `None` races Citadel's relays alone.
    pub(crate) workspace_relays: Option<Arc<workspace_relays::WorkspaceRelayCache>>,
    /// Citadel's relays as the agent asks for them itself (kernel/citadel_relays); `None` dials
    /// with a window's relays alone.
    pub(crate) citadel_relays: Option<Arc<citadel_relays::CitadelRelays>>,
    /// Whether a `wss://` server's address is kept over a restart (vpn/server_addresses.rs).
    #[cfg(all(feature = "vpn", unix))]
    pub(crate) saves_server_addresses: bool,
    /// The unattended VPN start-up file's account and role, when the binary was given one.
    #[cfg(feature = "vpn")]
    pub(crate) vpn_startup: Option<Arc<vpn::unattended::Unattended>>,
    /// Whether an account without a pin takes a VPN server list from a server whose certificate
    /// nobody verified (kernel/vpn/list_key.rs).
    #[cfg(feature = "vpn")]
    pub(crate) takes_uncertified_lists: bool,
    /// Each account's tunnel, which its session does not take along (kernel/vpn/drive.rs).
    #[cfg(feature = "vpn")]
    pub(crate) vpn_tunnels: vpn::drive::Tunnels,
    /// What is known of the kill switch's block, for a page with no account (kernel/vpn/block.rs).
    #[cfg(feature = "vpn")]
    pub(crate) vpn_block: vpn::block::BlockNotes,
    /// The network view's relay addresses, resolved by the system resolver (kernel/topology).
    pub(crate) relay_ips: Arc<topology::relay_ip_cache::RelayIpCache>,
    /// Each session's measured WebTransport standby path (kernel/web_transport), when the binary
    /// set `WebTransportUpgrade::Measure`; `None` asks nothing and dials nothing.
    pub(crate) web_transport: Option<Arc<web_transport::WebTransportStandby>>,
    /// The agent's questions for datagram pair seats, whose answers no window ever sees
    /// (kernel/datagram_pairs); `None` until the binary supplies the codec.
    pub(crate) datagram_pairs: Option<Arc<datagram_pairs::DatagramPairs>>,
    /// How apps' `citadel.session` servers are discovered, when the binary configured it
    /// (kernel/apps/session); `None` refuses every open as `not_configured`.
    pub(crate) app_sessions: Option<Arc<apps::AppSessionConfig>>,
    /// The device mailbox's messengers, when the binary configured them (kernel/multipath/live).
    pub(crate) messengers: Option<Arc<multipath::live::Messengers>>,
    /// The vault each account's RE-VFS seed is sealed under (kernel/revfs_seed), set with the
    /// node's key source; unset, every Connect is refused.
    pub(crate) revfs_vault: Arc<std::sync::OnceLock<revfs_seed::Vault>>,
    /// The RE-VFS keys of sessions being dialled, which the node's key source answers with
    /// until the session is recorded (kernel/revfs_seed/dialing.rs).
    pub(crate) revfs_dialing: revfs_seed::Dialing,
    /// The identity key each account pinned for each peer (kernel/p2p_kex), set with the node's
    /// key-exchange identity; unset, no peer has a pin and every exchange is unsigned.
    pub(crate) p2p_kex_pins: Arc<std::sync::OnceLock<Arc<p2p_kex::pins::PeerKeyPins>>>,
    /// Sessions kept across a restart, when the binary gave a shelf (kernel/kept_sessions).
    pub(crate) kept_sessions: Option<Arc<kept_sessions::KeptSessions>>,
    /// Sessions that ended in this process, kept shelf or not (kernel/kept_sessions).
    pub(crate) ended_sessions: kept_sessions::EndedSessions,
    /// What each account is on this device, set with the pins (kernel/p2p_kex/standing.rs).
    pub(crate) p2p_kex_standings:
        Arc<std::sync::OnceLock<Arc<p2p_kex::standings::DeviceStandings>>>,
    /// Each account's mailbox key pair on this device, set with the pins (kernel/mailbox_keys).
    pub(crate) mailbox_keys: Arc<std::sync::OnceLock<Arc<mailbox_keys::MailboxKeys>>>,
    /// The device pairings under way (kernel/pairing).
    pub(crate) pairings: Arc<pairing::pending::Pairings>,
    #[cfg(feature = "test-seams")]
    pub(crate) seams: test_seams::Seams,
    io: Arc<RwLock<Option<T>>>,
}

/// Resolves when the process is asked to stop (crate::stop); never in the browser, which has no
/// process to stop.
async fn stop_requested(enabled: bool) -> &'static str {
    #[cfg(not(target_arch = "wasm32"))]
    return crate::stop::requested(enabled).await;
    #[cfg(target_arch = "wasm32")]
    {
        let _ = enabled;
        std::future::pending().await
    }
}

impl<T, R: Ratchet> Clone for CitadelWorkspaceService<T, R> {
    fn clone(&self) -> Self {
        CitadelWorkspaceService {
            remote: self.remote.clone(),
            server_connection_map: self.server_connection_map.clone(),
            tx_to_localhost_clients: self.tx_to_localhost_clients.clone(),
            media_lanes: self.media_lanes.clone(),
            orphan_sessions: self.orphan_sessions.clone(),
            pending_peer_connect_signals: self.pending_peer_connect_signals.clone(),
            pending_peer_registrations: self.pending_peer_registrations.clone(),
            peer_username_cache: self.peer_username_cache.clone(),
            connecting_usernames: self.connecting_usernames.clone(),
            reconnect_policy: self.reconnect_policy,
            signed_out: self.signed_out.clone(),
            ilm_hosts: self.ilm_hosts.clone(),
            supervisor: self.supervisor,
            stop_on_signal: self.stop_on_signal,
            supervisors: self.supervisors.clone(),
            network_hints: self.network_hints.clone(),
            peer_paths: self.peer_paths.clone(),
            conversations: self.conversations.clone(),
            client_capabilities: self.client_capabilities.clone(),
            control_origins: self.control_origins.clone(),
            account_proofs: self.account_proofs.clone(),
            record_copies: self.record_copies.clone(),
            set_by: self.set_by.clone(),
            known_accounts: self.known_accounts.clone(),
            manifest_turn: self.manifest_turn.clone(),
            dial_turns: self.dial_turns.clone(),
            removals: self.removals.clone(),
            local_attempts: self.local_attempts.clone(),
            notices: self.notices.clone(),
            reminders: self.reminders.clone(),
            #[cfg(not(target_arch = "wasm32"))]
            updates: self.updates.clone(),
            key_challenges: self.key_challenges.clone(),
            browser_transfers: self.browser_transfers.clone(),
            #[cfg(not(target_arch = "wasm32"))]
            taking: self.taking.clone(),
            #[cfg(not(target_arch = "wasm32"))]
            gathering: self.gathering.clone(),
            os_launcher: self.os_launcher.clone(),
            server_certificate: self.server_certificate,
            connection_owner_checked: self.connection_owner_checked,
            tenant_hosts: self.tenant_hosts.clone(),
            server_frames: self.server_frames.clone(),
            telemetry: self.telemetry.clone(),
            apps: self.apps.clone(),
            link_previews: self.link_previews.clone(),
            operator: self.operator.clone(),
            machine: self.machine.clone(),
            identity: self.identity.clone(),
            workspace_relays: self.workspace_relays.clone(),
            citadel_relays: self.citadel_relays.clone(),
            #[cfg(all(feature = "vpn", unix))]
            saves_server_addresses: self.saves_server_addresses,
            #[cfg(feature = "vpn")]
            vpn_startup: self.vpn_startup.clone(),
            #[cfg(feature = "vpn")]
            takes_uncertified_lists: self.takes_uncertified_lists,
            #[cfg(feature = "vpn")]
            vpn_tunnels: self.vpn_tunnels.clone(),
            #[cfg(feature = "vpn")]
            vpn_block: self.vpn_block.clone(),
            relay_ips: self.relay_ips.clone(),
            web_transport: self.web_transport.clone(),
            datagram_pairs: self.datagram_pairs.clone(),
            app_sessions: self.app_sessions.clone(),
            messengers: self.messengers.clone(),
            revfs_vault: self.revfs_vault.clone(),
            revfs_dialing: self.revfs_dialing.clone(),
            p2p_kex_pins: self.p2p_kex_pins.clone(),
            kept_sessions: self.kept_sessions.clone(),
            ended_sessions: self.ended_sessions.clone(),
            p2p_kex_standings: self.p2p_kex_standings.clone(),
            mailbox_keys: self.mailbox_keys.clone(),
            pairings: self.pairings.clone(),
            #[cfg(feature = "test-seams")]
            seams: self.seams.clone(),
            io: self.io.clone(),
        }
    }
}

impl<T: IOInterface, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// `reconnect_policy` is how a session its server dropped is brought back; the
    /// agent's is `SERVER_RECONNECT`. Required, so every caller states it; so is
    /// `browser_transfers`, where browser uploads are written, and `os_launcher`, how a
    /// received file is opened, and `tenant_hosts`, the domain whose one-label hosts are dialled
    /// as hosted workspaces.
    pub fn new(
        io: T,
        reconnect_policy: ReconnectPolicy,
        browser_transfers: BrowserTransferRoot,
        os_launcher: Arc<dyn OsLauncher>,
        server_certificate: CertVerification,
        tenant_hosts: TenantHostSuffix,
    ) -> Self {
        let clients: Clients = Arc::new(RwLock::new(Default::default()));
        CitadelWorkspaceService {
            connection_owner_checked: io.serves_only_its_user(),
            remote: None,
            server_connection_map: Arc::new(RwLock::new(Default::default())),
            notices: Arc::new(notices::NoticeHub::new(None, clients.clone(), Vec::new())),
            reminders: Arc::new(reminders::Reminders::new(Arc::new(
                reminders::runner::SystemClock,
            ))),
            tx_to_localhost_clients: clients,
            media_lanes: Arc::new(RwLock::new(Default::default())),
            orphan_sessions: Arc::new(RwLock::new(Default::default())),
            pending_peer_connect_signals: Arc::new(RwLock::new(Default::default())),
            pending_peer_registrations: Arc::new(RwLock::new(Default::default())),
            peer_username_cache: Arc::new(RwLock::new(Default::default())),
            connecting_usernames: Arc::new(Mutex::new(HashSet::new())),
            reconnect_policy,
            signed_out: Default::default(),
            ilm_hosts: Arc::new(ilm::IlmRegistry::new(ilm::AGENT_PACING)),
            supervisor: None,
            stop_on_signal: false,
            supervisors: Default::default(),
            network_hints: None,
            peer_paths: Default::default(),
            conversations: Default::default(),
            client_capabilities: Default::default(),
            control_origins: Default::default(),
            account_proofs: Default::default(),
            record_copies: Default::default(),
            set_by: Default::default(),
            known_accounts: Default::default(),
            manifest_turn: Default::default(),
            dial_turns: Default::default(),
            removals: Default::default(),
            local_attempts: Default::default(),
            #[cfg(not(target_arch = "wasm32"))]
            updates: Default::default(),
            key_challenges: Default::default(),
            browser_transfers,
            #[cfg(not(target_arch = "wasm32"))]
            taking: Arc::default(),
            #[cfg(not(target_arch = "wasm32"))]
            gathering: Arc::default(),
            os_launcher,
            server_certificate,
            tenant_hosts,
            server_frames: Arc::new(multipath::ServerFrameRoutes::new(
                multipath::SERVER_FRAMES_HELD,
            )),
            telemetry: None,
            apps: Default::default(),
            link_previews: None,
            operator: None,
            machine: Arc::new(machine::Machine::here()),
            identity: None,
            workspace_relays: None,
            citadel_relays: None,
            #[cfg(all(feature = "vpn", unix))]
            saves_server_addresses: false,
            #[cfg(feature = "vpn")]
            vpn_startup: None,
            #[cfg(feature = "vpn")]
            takes_uncertified_lists: false,
            #[cfg(feature = "vpn")]
            vpn_tunnels: Default::default(),
            #[cfg(feature = "vpn")]
            vpn_block: Default::default(),
            relay_ips: Arc::new(topology::relay_ip_cache::RelayIpCache::new(
                Arc::new(topology::relay_ips::SystemResolver),
                topology::relay_ips::RELAY_IP_TIMING,
            )),
            web_transport: None,
            datagram_pairs: None,
            app_sessions: None,
            messengers: None,
            revfs_vault: Default::default(),
            revfs_dialing: Default::default(),
            p2p_kex_pins: Default::default(),
            kept_sessions: None,
            ended_sessions: Default::default(),
            p2p_kex_standings: Default::default(),
            mailbox_keys: Default::default(),
            pairings: Default::default(),
            #[cfg(feature = "test-seams")]
            seams: Default::default(),
            io: Arc::new(RwLock::new(Some(io))),
        }
    }

    /// Supervise every hosted account's links with `policy` (kernel/supervisor). The agent
    /// binary states its policy; a service that never calls this supervises nothing.
    pub fn with_supervisor(mut self, policy: supervisor::SupervisorPolicy) -> Self {
        self.supervisor = Some(policy);
        self
    }

    /// Shut the node down on SIGTERM, ctrl-c or an update, so its sessions end and their TURN
    /// allocations are released (crate::stop). The agent binaries ask for it; a service that
    /// never calls this leaves signals to its host.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn with_stop_on_signal(mut self) -> Self {
        self.stop_on_signal = true;
        self
    }

    /// Learn of network changes from `hints` instead of the OS: the in-page agent's worker has
    /// no route socket, and its page forwards what the browser knows (supervisor/adapters/hints.rs).
    pub fn with_network_hints(mut self, hints: supervisor::NetworkHints) -> Self {
        self.network_hints = Some(hints);
        self
    }

    /// Upload each opted-in session's telemetry through `uplink` (telemetry/uplink). The
    /// agent binary installs the uplink's collector in its logging; a service that never
    /// calls this uploads nothing.
    pub fn with_telemetry(mut self, uplink: crate::telemetry::TelemetryUplink) -> Self {
        self.telemetry = Some(Arc::new(uplink));
        self
    }

    /// Make outbound requests under `config`: link previews (kernel/link_preview), and apps'
    /// host egress (`AppFetch`, kernel/apps/net), asking each
    /// session's server what an install may reach in `authority`'s encoding. A service that
    /// never calls this, or calls it with no page origin, refuses every `AppFetch` as
    /// `NotConfigured`. Native only: the in-page agent's egress is the page's own `fetch`.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn with_app_net(
        mut self,
        config: apps::AppNetConfig,
        authority: Arc<dyn apps::HostNetAuthority>,
    ) -> Self {
        self.link_previews = link_preview::LinkPreviews::new(&config, apps::net::system_ports())
            .map(|previews| Arc::new(previews) as Arc<dyn link_preview::PreviewLinks>);
        self.apps = Arc::new(apps::AppsHost::with_net(config, authority));
        self
    }

    /// Say `version` is running, on the About page (`MachineStats`): the agent binary's own, which
    /// this crate cannot know.
    pub fn with_version(mut self, version: &str) -> Self {
        let mut machine = machine::Machine::here();
        machine.version = Some(version.to_string());
        self.machine = Arc::new(machine);
        self
    }

    /// Answer the owner's operator dashboard through `reads`, which holds the operator key
    /// (kernel/operator.rs). A service that never calls this answers every `OperatorStats` with
    /// `NotAvailable` and sends nothing.
    pub fn with_operator(mut self, reads: Arc<dyn operator::OperatorReads>) -> Self {
        self.operator = Some(reads);
        self
    }

    /// Race the workspace's own TURN servers beside Citadel's, asking each session's server for
    /// them in `codec`'s encoding (kernel/workspace_relays). A service that never calls this
    /// races Citadel's relays alone.
    pub fn with_workspace_relays(
        mut self,
        codec: Arc<dyn workspace_relays::WorkspaceRelayCodec>,
    ) -> Self {
        self.workspace_relays = Some(Arc::new(workspace_relays::WorkspaceRelayCache::new(codec)));
        self
    }

    /// Ask each session's server for Citadel's relays in `codec`'s encoding and keep them fresh
    /// (kernel/citadel_relays), so the agent's own dials carry a relay with no window involved.
    pub fn with_citadel_relays(
        mut self,
        codec: Arc<dyn workspace_relays::WorkspaceRelayCodec>,
    ) -> Self {
        self.citadel_relays = Some(Arc::new(citadel_relays::CitadelRelays::new(codec)));
        self
    }

    /// Hold a portable identity with `config`'s store, `/.well-known/citadel` fetch and
    /// challenge codec (kernel/identity). A service that never calls this refuses every
    /// identity request as `NotConfigured`.
    pub fn with_identity(mut self, config: identity::IdentityConfig) -> Self {
        self.identity = Some(Arc::new(identity::IdentityHost::new(config)));
        self
    }

    /// The node's RE-VFS key source (`NodeBuilder::with_revfs_key_source`): each signed-in
    /// account's key, from a seed sealed under the vault key `vault` keeps (kernel/revfs_seed).
    /// Required, once: a service never given a vault refuses every Connect, and a node without
    /// the source refuses every RE-VFS push.
    pub fn revfs_key_source(
        &self,
        vault: Arc<dyn revfs_seed::RevfsVaultStore>,
    ) -> Result<impl citadel_sdk::prelude::RevfsKeySource + 'static, String> {
        self.revfs_vault
            .set(revfs_seed::Vault::new(vault))
            .map_err(|_| "this service already has a RE-VFS vault".to_string())?;
        Ok(revfs_seed::key_source(
            self.server_connection_map.clone(),
            self.revfs_dialing.clone(),
        ))
    }

    /// The node's P2P key-exchange identity (`NodeBuilder::with_p2p_kex_identity`): each
    /// session signs its stages with its account's key, as its identity or as a device the
    /// identity certified (`stores.standings`), and the peers' keys are pinned in `stores.pins`
    /// (kernel/p2p_kex). Each account's mailbox key pair is loaded from `stores.mailbox_keys`.
    /// Required, once, before the node starts.
    pub async fn p2p_kex_identity(
        &self,
        stores: p2p_kex::KexStores,
    ) -> Result<citadel_sdk::prelude::P2pKexIdentities, String> {
        let pins = p2p_kex::pins::PeerKeyPins::load(stores.pins).await?;
        let standings = p2p_kex::standings::DeviceStandings::load(stores.standings).await?;
        let mailbox_keys = mailbox_keys::MailboxKeys::load(stores.mailbox_keys).await?;
        self.p2p_kex_pins
            .set(pins.clone())
            .map_err(|_| "this service already has a P2P key-exchange identity".to_string())?;
        self.p2p_kex_standings
            .set(standings.clone())
            .map_err(|_| "this service already has device standings".to_string())?;
        self.mailbox_keys
            .set(mailbox_keys)
            .map_err(|_| "this service already has mailbox keys".to_string())?;
        Ok(Arc::new(p2p_kex::KexIdentityPort {
            sessions: self.server_connection_map.clone(),
            clients: self.tx_to_localhost_clients.clone(),
            pins,
            standings,
        }))
    }

    /// Hold apps' `citadel.session`s (kernel/apps/session), discovering their servers by
    /// `config`. It also needs `with_identity` and `with_app_net` (the server's grants).
    /// Run a device-mailbox messenger for each signed-in session that asks for one, with
    /// `config`'s limits. Without it every mailbox request is refused as `NotConfigured`.
    pub fn with_messenger(
        mut self,
        config: multipath::live::MessengerConfig,
    ) -> Result<Self, String> {
        self.messengers = Some(Arc::new(multipath::live::Messengers::new(config)?));
        Ok(self)
    }

    pub fn with_app_sessions(mut self, config: apps::AppSessionConfig) -> Self {
        self.app_sessions = Some(Arc::new(config));
        self
    }

    pub fn remote(&self) -> &NodeRemote<R> {
        self.remote.as_ref().expect("Kernel not loaded")
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl<R: Ratchet> CitadelWorkspaceService<TcpIOInterface, R> {
    pub async fn new_tcp(
        bind_address: SocketAddr,
        reconnect_policy: ReconnectPolicy,
        browser_transfers: BrowserTransferRoot,
        os_launcher: Arc<dyn OsLauncher>,
        server_certificate: CertVerification,
        tenant_hosts: TenantHostSuffix,
    ) -> std::io::Result<CitadelWorkspaceService<TcpIOInterface, R>> {
        let io = TcpIOInterface::new(bind_address).await?;
        Ok(CitadelWorkspaceService::new(
            io,
            reconnect_policy,
            browser_transfers,
            os_launcher,
            server_certificate,
            tenant_hosts,
        ))
    }
}

impl<R: Ratchet> CitadelWorkspaceService<InMemoryInterface, R> {
    /// Generates an in-memory service connector and kernel. This is useful for programs that do not need
    /// networking to connect between the application and the internal service
    pub fn new_in_memory(
        reconnect_policy: ReconnectPolicy,
        browser_transfers: BrowserTransferRoot,
        os_launcher: Arc<dyn OsLauncher>,
        server_certificate: CertVerification,
        tenant_hosts: TenantHostSuffix,
    ) -> (
        InternalServiceConnector<InMemoryInterface>,
        CitadelWorkspaceService<InMemoryInterface, R>,
    ) {
        let (tx_to_consumer, rx_from_consumer) = tokio::sync::mpsc::unbounded_channel();
        let (tx_to_svc, rx_from_svc) = tokio::sync::mpsc::unbounded_channel();
        let connector = InternalServiceConnector {
            sink: WrappedSink {
                inner: InMemorySink(tx_to_svc),
            },
            stream: WrappedStream::new(InMemoryStream(rx_from_consumer)),
        };
        let io = InMemoryInterface {
            sink: Some(tx_to_consumer),
            stream: Some(rx_from_svc),
        };
        let kernel = CitadelWorkspaceService::new(
            io,
            reconnect_policy,
            browser_transfers,
            os_launcher,
            server_certificate,
            tenant_hosts,
        );
        (connector, kernel)
    }
}

/// Wrapper around PeerChannelSendHalf that allows cloning for async-safe access.
/// This enables us to drop the RwLock on server_connection_map before awaiting sends.
pub type AsyncSink<R> = Arc<tokio::sync::Mutex<PeerChannelSendHalf<R>>>;

/// Information about a file picked via the native file picker dialog.
/// Stored temporarily to allow subsequent SendFile requests to reference the picked file.
#[derive(Debug, Clone)]
pub struct PickedFileInfo {
    /// Full path to the picked file
    pub file_path: PathBuf,
    /// File name (basename)
    pub file_name: String,
    /// File size in bytes
    pub file_size: u64,
    /// When the file was picked (for expiration/cleanup)
    pub picked_at: Instant,
}

#[allow(dead_code)]
pub struct Connection<R: Ratchet> {
    pub sink_to_server: AsyncSink<R>,
    pub client_server_remote: ClientServerRemote<R>,
    pub peers: HashMap<u64, PeerConnection<R>>,
    /// Contacts whose links the SDK carries to this session's next sign-in, set aside until
    /// each resumes or ends (reconnect/carried.rs). Nothing sends through them.
    pub(crate) carried: HashMap<u64, PeerConnection<R>>,
    /// Contacts released while set aside, until the link the SDK carried for each has ended
    /// (reconnect/carried_release.rs).
    pub(crate) releasing: HashMap<u64, Option<reconnect::instance::Instance>>,
    /// Every localhost connection attached to this session, primary first.
    /// See kernel/session_subscribers.rs.
    pub(crate) subscribers: SessionSubscribers,
    /// Proofs a password attach handed out, for re-attaching without it.
    /// See kernel/attach_tokens.rs.
    pub(crate) attach_tokens: attach_tokens::AttachTokens,
    pub c2s_file_transfer_handlers: HashMap<ObjectId, Option<ObjectTransferHandler>>,
    /// Group channels this session is a member of. Not a plain HashMap: the
    /// map was insert-only, so entries outlived the membership they described
    /// and a GroupMessage to a group the user had left still found a working
    /// sender and reported success. See kernel/group_channels.rs for how
    /// entries expire when this session leaves or ends a group.
    pub groups: group_channels::GroupChannels,
    /// Invitations not yet answered; kept with the session so a closed tab does not lose them.
    /// See kernel/pending_group_invites.rs.
    pub(crate) pending_group_invites: pending_group_invites::PendingGroupInvites,
    pub username: String,
    pub server_address: String,
    /// The `host[:port]` the account registered to, as typed; `None` for an
    /// account registered before the agent recorded it. See kernel/server_host.rs.
    pub server_host: Option<String>,
    /// Storage for files picked via PickFile command.
    /// Key is the request_id from the PickFile request.
    /// Used to resolve FileSource::PickFileRef in SendFile commands.
    pub picked_files: HashMap<Uuid, PickedFileInfo>,
    /// Pending REVFS pull request ids, consumed when the matching Receiver
    /// handle arrives so its ticks carry the browser's request_id.
    /// See kernel/revfs_correlation.rs for the mechanism.
    pub revfs_correlations: revfs_correlation::RevfsCorrelations,
    /// Pending SendFile request ids by SDK ticket, consumed when the Sender
    /// handle arrives. See kernel/send_correlation.rs.
    pub send_correlations: send_correlation::SendCorrelations,
    /// The transfer streams this session is moving. See kernel/held_transfers.rs.
    pub(crate) held_transfers: held_transfers::HeldTransfers,
    /// Browser files being staged chunk by chunk. See kernel/staged_uploads.rs.
    pub staged_uploads: staged_uploads::StagedUploads,
    /// Files this session pulled that the page may read. See kernel/pulled_reads.rs.
    pub(crate) pulled_reads: pulled_reads::PulledReads,
    /// Chat files this session accepted, cached from the account's store. See kernel/received_reads.rs.
    pub(crate) received_reads: pulled_reads::PulledReads,
    /// The client-side password hash this session was opened with.
    ///
    /// Consulted when a later `Connect` names this session's username, so the
    /// session cannot be handed over -- message stream and all -- to a caller
    /// who only knew the username. See kernel/credential_fingerprint.rs for why
    /// this is a recorded fingerprint rather than a local credential check.
    pub credential_fingerprint: Option<Vec<u8>>,
    /// The relay half a window last sent; see requests/peer/answer.rs.
    pub(crate) window_relay: Option<PeerTurnConfig>,
    /// The peer session passwords windows gave, per peer; see kernel/peer_session_passwords.rs.
    pub(crate) peer_session_passwords: peer_session_passwords::PeerSessionPasswords,
    /// What the session was opened with, so a server drop can be reconnected.
    /// In memory only. See kernel/reconnect/mod.rs.
    pub(crate) reconnect: reconnect::Credentials,
    /// What the sign-in proved, and the SDK handle for managing the account's factors.
    pub(crate) sign_in: sign_in::SessionSignIn<R>,
    /// The account's RE-VFS key, established at Connect (kernel/revfs_seed).
    pub(crate) revfs_key: citadel_sdk::prelude::RevfsKey,
    /// The account's P2P signing key (the SDK's `AccountManager::p2p_signing_key`), read at
    /// Connect whatever the sign-in method; `None` only if the account record could not be read,
    /// and then the session's exchanges go unsigned (kernel/p2p_kex).
    pub(crate) p2p_kex_signer: Option<citadel_sdk::prelude::AccountSigningKey>,
    /// The id the session's server resumes it under, as the server named itself at connect;
    /// `None` from one that named none. Held to the pinned key (identity/challenge.rs).
    pub(crate) resumes_under: Option<citadel_sdk::prelude::ServerId>,
    pub(crate) link: reconnect::LinkState,
    /// Whether the protocol is healing the link; apart from `link` (kernel/reconnect/heal.rs says why).
    pub(crate) heal: reconnect::heal::Heal,
    /// The SDK session the link is; a drop report of another is not this link's.
    /// See kernel/reconnect/instance.rs.
    pub(crate) instance: reconnect::instance::Instance,
    pub(crate) handoff: reconnect::Handoff,
    /// What the session says and the lanes it said it on. See kernel/negotiation.rs.
    pub(crate) hellos: negotiation::Hellos<R>,
    /// The path policy the server sent at sign-in: whether VPN traffic may ride our relays.
    pub(crate) server_policy: Option<citadel_sdk::prelude::PathPolicy>,
    /// The workspace's advertised VPN servers, as last accepted (kernel/vpn/advertised.rs).
    #[cfg(feature = "vpn")]
    pub(crate) vpn_servers: vpn::workspace_servers::WorkspaceServers,
    /// How each peer stands with the account's exit, by the workspace server's last word
    /// (07 §7.10; kernel/vpn/standings).
    #[cfg(feature = "vpn")]
    pub(crate) vpn_standings: vpn::standings::Standings,
    /// Each connection's VPN datagrams, the server's and the peers' (kernel/vpn/taps.rs).
    #[cfg(feature = "vpn")]
    pub(crate) vpn_taps: vpn::tap_udp::VpnTaps,
    /// The account's exit for its peers, off until it is started.
    #[cfg(feature = "vpn")]
    pub(crate) vpn_offering: vpn::offering::Offering,
    /// The person's lending of this computer's line, over with the session.
    #[cfg(feature = "vpn")]
    pub(crate) vpn_lent: vpn::lend::Lent,
}

#[allow(dead_code)]
pub struct PeerConnection<R: Ratchet> {
    pub sink: AsyncSink<R>,
    /// The peer's device this link reaches: what its key exchange named
    /// (`p2p_kex::link_device`). ILM keeps one conversation per peer device.
    pub(crate) device: DeviceId,
    /// The SDK's P2P connection the sink is; a disconnect report of another is not this
    /// peer's. See kernel/reconnect/instance.rs.
    pub(crate) instance: Option<reconnect::instance::Instance>,
    /// Optional PeerRemote for advanced operations (file transfers, etc.)
    /// May be None for acceptor-side connections where we only have the channel.
    remote: Option<PeerRemote<R>>,
    handler_map: HashMap<ObjectId, Option<ObjectTransferHandler>>,
    subscribers: SessionSubscribers,
    /// Where this peer's UDP transport currently lives. The SDK delivers the
    /// channel at most once per peer connection, so media sessions borrow the
    /// halves through this state machine and return them on close — consuming
    /// them would make every call after the first impossible.
    pub udp: UdpState<R>,
    /// The live call with this peer, if any. Dropping it stops the inbound pump.
    ///
    /// Boxed because a MediaSession carries the packetizer's 256-entry
    /// per-track sequence table — over a kilobyte — and this struct is stored
    /// per peer whether or not there is ever a call. Inline, every peer paid for
    /// a call almost none of them make.
    pub media: Option<Box<PeerMediaSession<R>>>,
    /// Keeps the peer's TURN route from being released as idle while a call is on: the SDK's
    /// idle rule counts messages and files, not a call's datagrams (`PathControl::hold`).
    pub media_hold: Option<PathHold>,
    /// Bumped by every media close/teardown. An open that had to await captures
    /// this first and refuses to install its session if the value moved, so a
    /// close landing mid-open wins instead of leaving a zombie session.
    pub media_generation: u64,
    /// The localhost connection whose `MediaOpen` is currently awaiting a UDP
    /// channel, if one is.
    ///
    /// A close bumps `media_generation` even when no session exists yet, so
    /// that a close landing mid-open cancels it rather than letting a zombie
    /// pump install itself. That bump is unauthenticated on its own: once a
    /// reconnect hands the client a fresh uuid, a delayed `MediaClose` from the
    /// dead connection would cancel the NEW connection's open. Recording who is
    /// opening lets the close tell "the owner changed its mind" from "a stale
    /// connection is cancelling someone else's call".
    pub media_pending_owner: Option<Uuid>,
}

#[allow(dead_code)]
pub struct GroupConnection {
    key: MessageGroupKey,
    tx: GroupChannelSendHalf,
    cid: u64,
}

impl<R: Ratchet> Connection<R> {
    #[allow(clippy::too_many_arguments)]
    fn new(
        sink: PeerChannelSendHalf<R>,
        client_server_remote: ClientServerRemote<R>,
        subscribers: SessionSubscribers,
        username: String,
        server_address: String,
        server_host: Option<String>,
        credential_fingerprint: Option<Vec<u8>>,
        reconnect: reconnect::Credentials,
        sign_in: sign_in::SessionSignIn<R>,
        revfs_key: citadel_sdk::prelude::RevfsKey,
        server_hello: Option<negotiation::Sent<R>>,
    ) -> Self {
        Connection {
            peers: HashMap::new(),
            carried: HashMap::new(),
            releasing: Default::default(),
            instance: sink.channel_id(),
            sink_to_server: Arc::new(tokio::sync::Mutex::new(sink)),
            client_server_remote,
            subscribers,
            attach_tokens: Default::default(),
            c2s_file_transfer_handlers: HashMap::new(),
            username,
            groups: group_channels::GroupChannels::new(),
            pending_group_invites: Default::default(),
            server_address,
            server_host,
            picked_files: HashMap::new(),
            revfs_correlations: revfs_correlation::RevfsCorrelations::default(),
            send_correlations: send_correlation::SendCorrelations::default(),
            held_transfers: held_transfers::HeldTransfers::default(),
            staged_uploads: staged_uploads::StagedUploads::default(),
            pulled_reads: pulled_reads::PulledReads::new(picked_files::MAX_PICKED_FILES),
            received_reads: pulled_reads::PulledReads::new(received_reads::MAX_CACHED_RECEIVED),
            credential_fingerprint,
            window_relay: None,
            peer_session_passwords: Default::default(),
            reconnect,
            sign_in,
            revfs_key,
            p2p_kex_signer: None,
            resumes_under: None,
            link: reconnect::LinkState::Up,
            heal: reconnect::heal::Heal::default(),
            handoff: reconnect::Handoff::default(),
            // A new session says no roles until its account's choice is read (volunteer::apply).
            hellos: negotiation::Hellos::new(negotiation::Says::default(), server_hello),
            server_policy: None,
            #[cfg(feature = "vpn")]
            vpn_servers: Default::default(),
            #[cfg(feature = "vpn")]
            vpn_standings: vpn::standings::Standings::default(),
            #[cfg(feature = "vpn")]
            vpn_taps: Default::default(),
            #[cfg(feature = "vpn")]
            vpn_offering: Default::default(),
            #[cfg(feature = "vpn")]
            vpn_lent: Default::default(),
        }
    }

    fn add_peer_connection(
        &mut self,
        peer_cid: u64,
        device: DeviceId,
        sink: PeerChannelSendHalf<R>,
        remote: PeerRemote<R>,
        udp_rx: Option<OneshotReceiver<UdpChannel<R>>>,
    ) {
        self.upsert_peer_connection(peer_cid, device, sink, Some(remote), udp_rx);
    }

    /// Add a peer connection without a PeerRemote (for acceptor-side channels)
    pub fn add_peer_connection_channel_only(
        &mut self,
        peer_cid: u64,
        device: DeviceId,
        sink: PeerChannelSendHalf<R>,
        udp_rx: Option<OneshotReceiver<UdpChannel<R>>>,
    ) {
        self.upsert_peer_connection(peer_cid, device, sink, None, udp_rx);
    }

    /// Insert-or-update. On update the fresh sink replaces the stale one, but a
    /// live media session and its UDP transport survive: blind `insert` used to
    /// replace the whole entry on duplicate PeerChannelCreated events or mid-call
    /// re-handshakes, and the replaced entry's Drop aborted the call's inbound
    /// pump — silently destroying a working call.
    fn upsert_peer_connection(
        &mut self,
        peer_cid: u64,
        device: DeviceId,
        sink: PeerChannelSendHalf<R>,
        remote: Option<PeerRemote<R>>,
        udp_rx: Option<OneshotReceiver<UdpChannel<R>>>,
    ) {
        #[cfg(feature = "vpn")]
        let udp_rx = udp_rx.map(|rx| {
            vpn::tap_udp::tap_offer(&self.vpn_taps, vpn::other_end::OtherEnd::Peer(peer_cid), rx)
        });
        match self.peers.entry(peer_cid) {
            std::collections::hash_map::Entry::Occupied(mut entry) => {
                let peer = entry.get_mut();
                // A new link may reach another of the peer's devices.
                peer.device = device;
                peer.instance = sink.connection_id();
                peer.sink = Arc::new(tokio::sync::Mutex::new(sink));
                if remote.is_some() {
                    peer.remote = remote;
                }
                // The offer is kept with the connection that made it, which is the one this
                // peer is now reached by; offers of the connections it replaced are discarded
                // (media/tagged_offer.rs). A live call keeps the channel it has and an open
                // mid-await keeps its marker: the offer waits beside either.
                if let Some(rx) = udp_rx {
                    let discarded = peer.udp.offer(peer.instance, rx);
                    if discarded > 0 {
                        citadel_sdk::logging::info!(target: "citadel", "[Media] peer {peer_cid} is reached by connection {:?}: {discarded} UDP offer(s) of the connection(s) it replaced discarded", peer.instance);
                    }
                }
            }
            std::collections::hash_map::Entry::Vacant(entry) => {
                let instance = sink.connection_id();
                entry.insert(PeerConnection {
                    device,
                    instance,
                    sink: Arc::new(tokio::sync::Mutex::new(sink)),
                    remote,
                    handler_map: HashMap::new(),
                    subscribers: self.subscribers.clone(),
                    udp: UdpState::from_optional_channel(instance, udp_rx),
                    media: None,
                    media_hold: None,
                    media_generation: 0,
                    media_pending_owner: None,
                });
            }
        }
    }

    /// The SDK restored this peer's UDP channel after a path recovery, on connection `of`. A
    /// live call moves to it; an open mid-await takes it into its race; otherwise it is offered
    /// to the peer's next open. `false` when the peer is gone, is reached by another connection
    /// than `of`, or an open already took one.
    ///
    /// The one caller of `MediaSession::rebind_transport`: a live call's channel changes here
    /// and nowhere else (scripts/check-media-selects-by-id.mjs).
    pub(crate) fn offer_restored_udp(
        &mut self,
        peer_cid: u64,
        of: media::OfConnection,
        #[cfg_attr(not(feature = "vpn"), allow(unused_mut))] mut channel: UdpChannel<R>,
    ) -> bool {
        let session_cid = self.session_cid();
        #[cfg(feature = "vpn")]
        let vpn_taps = self.vpn_taps.clone();
        // A link that resumed may have its channel before its contact is listed again.
        let Some(peer) = self.contact_mut(peer_cid) else {
            return false;
        };
        // A route change stays inside one connection. A channel restored on a connection the
        // peer is no longer reached by is that connection's last word, not this call's channel.
        if !media::belongs(of, peer.instance) {
            return false;
        }
        #[cfg(feature = "vpn")]
        vpn::tap_udp::tap_channel(
            &vpn_taps,
            vpn::other_end::OtherEnd::Peer(peer_cid),
            &mut channel,
        );
        if let Some(call) = peer.media.as_mut().filter(|call| call.binding().is_on(of)) {
            let (tx, rx) = channel.split();
            let spare = match std::mem::replace(&mut peer.udp, UdpState::Unavailable) {
                UdpState::Lent { spare, .. } => spare,
                _ => media::Offers::default(),
            };
            peer.udp = UdpState::Lent {
                tx: tx.clone(),
                spare,
            };
            call.rebind_transport(tx, rx, session_cid, peer_cid);
            return true;
        }
        // An open waiting for a channel takes this one into its race (`LateOffer`).
        let channel = match &mut peer.udp {
            UdpState::Opening { late, .. } => return late.deliver(channel).is_ok(),
            _ => channel,
        };
        let (tx, rx) = tokio::sync::oneshot::channel();
        if tx.send(channel).is_err() {
            return false;
        }
        peer.udp.offer(of, rx);
        true
    }

    /// `peer_cid`'s entry, listed or set aside while the SDK carries its link.
    fn contact(&self, peer_cid: u64) -> Option<&PeerConnection<R>> {
        self.peers
            .get(&peer_cid)
            .or_else(|| self.carried.get(&peer_cid))
    }

    /// As `contact`, to change it.
    fn contact_mut(&mut self, peer_cid: u64) -> Option<&mut PeerConnection<R>> {
        match self.peers.get_mut(&peer_cid) {
            Some(listed) => Some(listed),
            None => self.carried.get_mut(&peer_cid),
        }
    }

    /// The ids of the file offers this session's contacts made and nobody answered.
    pub(crate) fn contacts_offers(&self) -> impl Iterator<Item = &ObjectId> {
        self.peers
            .values()
            .chain(self.carried.values())
            .flat_map(|contact| contact.handler_map.keys())
    }

    fn add_object_transfer_handler(
        &mut self,
        peer_cid: u64,
        object_id: ObjectId,
        handler: Option<ObjectTransferHandler>,
    ) {
        if self.session_cid() == peer_cid {
            // C2S
            self.c2s_file_transfer_handlers.insert(object_id, handler);
        } else {
            // P2P
            if let Some(peer_connection) = self.contact_mut(peer_cid) {
                peer_connection.handler_map.insert(object_id, handler);
            }
        }
    }

    pub fn add_group_channel(
        &mut self,
        group_key: MessageGroupKey,
        group_channel: GroupConnection,
    ) {
        // The insert wraps the SDK send half so the entry expires when this
        // session leaves or ends the group — a bare HashMap insert left the
        // entry (and the membership it implied) alive for the whole session.
        self.groups.insert(group_key, group_channel);
    }

    /// The size of the file offered as `object_id`, while the offer is unanswered.
    fn offered_bytes(&self, peer_cid: u64, object_id: ObjectId) -> Option<u64> {
        let offers = match self.session_cid() == peer_cid {
            true => &self.c2s_file_transfer_handlers,
            false => &self.contact(peer_cid)?.handler_map,
        };
        let offer = offers.get(&object_id)?.as_ref()?;
        Some(offer.metadata.length())
    }

    fn take_file_transfer_handle(
        &mut self,
        peer_cid: u64,
        object_id: ObjectId,
    ) -> Option<Option<ObjectTransferHandler>> {
        if self.session_cid() == peer_cid {
            // C2S
            self.c2s_file_transfer_handlers.remove(&object_id)
        } else {
            // P2P
            let peer_connection = self.contact_mut(peer_cid)?;
            peer_connection.handler_map.remove(&object_id)
        }
    }

    /// Returns the CID of this C2S connection
    fn session_cid(&self) -> u64 {
        self.client_server_remote.user().get_session_cid()
    }
}

impl<T: IOInterface, R: Ratchet> CitadelWorkspaceService<T, R> {
    // Query SDK for active sessions. Useful for when determining if there is asymmetry between the inner protocol
    // and the internal service
    pub async fn client_or_peer_in_protocol(
        &self,
        cid: u64,
        peer_cid: Option<u64>,
    ) -> Result<bool, NetworkError> {
        self.remote().sessions().await.map(|sessions| {
            let conn = sessions.sessions.iter().find(|sess| sess.cid == cid);
            if let Some(conn) = conn {
                if let Some(peer_cid) = peer_cid {
                    conn.connections
                        .iter()
                        .any(|conn| conn.peer_cid.unwrap_or(0) == peer_cid)
                } else {
                    // C2S connected already
                    true
                }
            } else {
                false
            }
        })
    }
}

#[async_trait]
impl<T: IOInterface + Sync, R: Ratchet> NetKernel<R> for CitadelWorkspaceService<T, R> {
    fn load_remote(&mut self, node_remote: NodeRemote<R>) -> Result<(), NetworkError> {
        self.remote = Some(node_remote);
        Ok(())
    }

    async fn on_start(&self) -> Result<(), NetworkError> {
        self.was_away().await;
        self.note_saved_fields_not_kept().await;
        #[cfg(all(feature = "vpn", unix))]
        vpn::server_addresses::before_sign_in(self).await;
        #[cfg(feature = "vpn")]
        {
            vpn::block::watch_what_is_left(self);
            vpn::unattended::start(self);
        }
        let this = self.clone();
        let remote = self.remote.clone().ok_or_else(|| {
            NetworkError::msg("Kernel remote not initialized when on_start called")
        })?;
        let remote_for_closure = remote.clone();
        let mut io = self.io.write().take().expect("Already called");

        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();

        let tcp_connection_map = &self.tx_to_localhost_clients;
        let media_lanes = &self.media_lanes;
        let server_connection_map = &self.server_connection_map;

        let listener_task = async move {
            while let Some((sink, stream)) = io.next_connection().await {
                let (tx1, rx1) = tokio::sync::mpsc::unbounded_channel::<InternalServiceResponse>();
                // Media gets a second, bounded lane to the same socket. Created
                // here beside the reliable one so every connection has both for
                // its whole life, rather than appearing when a call starts and
                // needing a null case everywhere else.
                let (media_tx, media_rx) = media_lane(MEDIA_LANE_CAPACITY);
                let id = Uuid::new_v4();
                let origin = self.control_origins.admit(id, T::handshake_origin(&sink));
                let proofs = self.account_proofs.admit(id);
                tcp_connection_map.write().insert(id, tx1);
                media_lanes.write().insert(id, media_tx);
                io.spawn_connection_handler(
                    sink,
                    stream,
                    tx.clone(),
                    rx1,
                    media_rx,
                    id,
                    (origin, proofs),
                    tcp_connection_map.clone(),
                    media_lanes.clone(),
                    server_connection_map.clone(),
                    self.orphan_sessions.clone(),
                    self.client_capabilities.clone(),
                    self.supervisors.clone(),
                    self.supervises_p2p(),
                    self.telemetry
                        .as_ref()
                        .is_some_and(|uplink| uplink.takes_browser_console()),
                    self.link_previews.is_some(),
                    self.connection_owner_checked,
                    #[cfg(feature = "vpn")]
                    self.vpn_tunnels.clone(),
                );
            }
            Ok(())
        };

        let _server_connection_map = &self.server_connection_map;

        let inbound_command_task = async move {
            while let Some((command, conn_id)) = rx.recv().await {
                let this = this.clone();
                // Every line the handler logs is attributed to the session it acts for.
                let span = crate::telemetry::span::optional_session_span(command.session_cid());

                // Here, where requests are still in the order they came (send_order.rs).
                let turn = this.apps.sessions.sends.arrived(conn_id, &command);

                let task = async move {
                    let _mine = turn.comes().await;
                    if let Some(HandledRequestResult { response, uuid }) =
                        handle_request(&this, conn_id, command).await
                    {
                        if let Err(err) = send_response_to_tcp_client(
                            &this.tx_to_localhost_clients,
                            response,
                            uuid,
                        ) {
                            // The localhost CONNECTION is gone. The SESSIONS are not.
                            //
                            // A failed send is the ordinary case of a tab navigating
                            // between a request and its response: a refresh at the wrong
                            // moment must not sign anyone out.
                            //
                            // `ext.rs` states the rule for exactly this case: "ALWAYS
                            // preserve sessions when TCP drops... Sessions are only
                            // explicitly cleaned up via: 1. Disconnect request
                            // (user-initiated logout) 2. Deregister request (account
                            // deletion)". This was a third path, and the one nobody
                            // asked for.
                            //
                            // The channel and the media lane DO go: those belong to
                            // the dead connection. The session belongs to the user.
                            error!(target: "citadel", "Failed to send response to TCP client: {err:?}");
                            this.tx_to_localhost_clients.write().remove(&uuid);
                            if let Some(lane) = this.media_lanes.write().remove(&uuid) {
                                lane.close();
                            }
                        }
                    }
                };

                // Spawn the task to allow for parallel request handling
                drop(crate::telemetry::span::spawn_in_span(span, task));
            }
            Ok(())
        };

        let sweeper = conversations::retention::sweeper(self.clone());
        let accounts = remote_for_closure
            .account_manager()
            .get_persistence_handler();
        if let Err(err) = pairing::set_aside::put_back_all(accounts).await {
            error!(target: "citadel", "[Devices] What a pairing set aside was not put back: {err}");
        }
        kept_sessions::restore_kept_sessions(self);

        let res = tokio::select! {
            res0 = listener_task => res0,
            res1 = inbound_command_task => res1,
            () = sweeper => Ok(()),
            () = updates::run(self.clone()) => Ok(()),
            () = crate::telemetry::uplink::run(self.clone()) => Ok(()),
            _ = stop_requested(self.stop_on_signal) => Ok(()),
        };

        warn!(target: "citadel", "Shutting down service because a critical task finished. {res:?}");
        remote_for_closure.shutdown().await?;
        res
    }

    async fn on_node_event_received(&self, message: NodeResult<R>) -> Result<(), NetworkError> {
        // Log and continue. Returning Err here does NOT fail one event — the
        // SDK's KernelExecutor treats it as fatal:
        //
        //   if let Err(err) = kernel_ref.on_node_event_received(message).await {
        //       log::error!(target: "citadel", "Kernel threw an error: {:?}. Will end", err);
        //       citadel_server_remote.clone().shutdown().await?;
        //
        // so ONE failed delivery shut down the entire local agent — every
        // session for every account multiplexed through it — and with the
        // default in-memory backend, every account with it.
        //
        // The reachable triggers are ordinary: a P2P channel arriving for a
        // session that was just removed from the map (connect.rs removes and
        // then sleeps 200ms before reconnecting), or a send to a tcp entry
        // whose receiver was dropped a moment ago because a tab closed. Neither
        // means the node cannot continue; both used to end it.
        //
        // Err is reserved for conditions that genuinely mean this kernel cannot
        // keep running. A per-session routing failure is not one.
        let session_cid = message.callback_key().and_then(|key| key.session_cid);
        let span = crate::telemetry::span::optional_session_span(session_cid);
        if let Err(error) = citadel_sdk::logging::tracing::Instrument::instrument(
            responses::handle_node_result(self, message),
            span,
        )
        .await
        {
            error!(target: "citadel", "[Kernel] Failed to handle node event: {error:?}. Continuing — this is not fatal to the agent.");
        }
        Ok(())
    }

    async fn on_stop(&mut self) -> Result<(), NetworkError> {
        Ok(())
    }
}

fn send_response_to_tcp_client(
    hash_map: &Arc<RwLock<HashMap<Uuid, UnboundedSender<InternalServiceResponse>>>>,
    response: InternalServiceResponse,
    uuid: Uuid,
) -> Result<(), NetworkError> {
    let map = hash_map.read();

    match map.get(&uuid) {
        Some(sender) => sender.send(response).map_err(|err| {
            NetworkError::generic(format!("Failed to send response to TCP client: {err:?}"))
        }),
        None => {
            // Log a warning instead of returning an error that crashes the service
            warn!(target: "citadel", "TCP connection not found: {uuid:?} - response will be dropped");
            Ok(())
        }
    }
}

// TODO: return scoped wrapper type
fn create_client_server_remote<R: Ratchet>(
    conn_type: VirtualTargetType,
    remote: NodeRemote<R>,
    security_settings: SessionSecuritySettings,
) -> ClientServerRemote<R> {
    ClientServerRemote::new(conn_type, remote, security_settings, None, None)
}

pub(crate) async fn sink_send_payload<T: IOInterface>(
    payload: InternalServiceResponse,
    sink: &mut T::Sink,
) -> Result<(), <T::Sink as Sink<InternalServicePayload>>::Error> {
    sink.send(InternalServicePayload::Response(payload)).await
}

pub(crate) fn send_to_kernel(
    request: InternalServiceRequest,
    sender: &UnboundedSender<(InternalServiceRequest, Uuid)>,
    conn_id: Uuid,
) -> Result<(), NetworkError> {
    sender.send((request, conn_id))?;
    Ok(())
}
