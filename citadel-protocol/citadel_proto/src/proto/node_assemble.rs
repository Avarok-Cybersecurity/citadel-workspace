//! Building a node: its listener bound, its NAT observed, its session manager made. Kept apart
//! from running it ([`CitadelNode::load`]) so that this crate's tests can hold the session
//! manager of a node they run.

use super::*;

impl<R: Ratchet, T: PlatformOps> CitadelNode<R, T> {
    /// The node, bound and with its session manager, not yet running ([`Self::load`] runs it).
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn assemble(
        local_node_type: NodeType,
        to_kernel: UnboundedSender<NodeResult<R>>,
        account_manager: AccountManager<R, R>,
        underlying_proto: ServerMode<T>,
        client_config: Option<T::ClientConfig>,
        stun_servers: citadel_wire::stun_servers::StunServers,
        turn_servers: Option<Vec<crate::proto::session::TurnServerConfig>>,
        direct_path: crate::proto::peer::direct_probe::DirectPathPolicy,
        max_security_level: citadel_types::crypto::MaxSecurityLevel,
        revfs_keys: Option<citadel_crypt::revfs_seal::RevfsKeys>,
        p2p_kex_identity: Option<crate::proto::peer::kex_auth::P2pKexIdentities>,
        server_only_session_init_settings: Option<ServerOnlySessionInitSettings>,
        websocket_listener: Option<citadel_io::WebSocketListen>,
        webtransport: citadel_io::WebTransportSetup,
        pre_built_listener: Option<T::Listener>,
        link_mode: crate::proto::link::LinkManagerMode,
        direct_transports: crate::proto::peer::webrtc_path::transports::DirectTransports,
        path_switch: citadel_types::proto::PathSwitchConfig,
        turn_preference: citadel_types::proto::TurnPreference,
        path_ranking: citadel_types::proto::PathRanking,
    ) -> io::Result<(Self, Option<LocalSet>)> {
        let (primary_socket, bind_addr) = match local_node_type {
            NodeType::Server(bind_addr) => {
                if let Some(listener) = pre_built_listener {
                    // Serverless mode: use injected listener.
                    let addr = T::from_socket_addr(bind_addr);
                    (Some(listener), Some(addr))
                } else {
                    // Normal mode: bind to address.
                    let (listener, addr) =
                        T::bind(underlying_proto.clone(), T::from_socket_addr(bind_addr)).await?;
                    let listener = T::bind_with_websocket(listener, websocket_listener).await?;
                    let listener =
                        T::bind_with_webtransport(listener, webtransport.listener).await?;
                    (Some(listener), Some(addr))
                }
            }

            NodeType::Peer => (None, None),
        };

        if let Some(local_bind_addr) = &bind_addr {
            log::info!(target: "citadel", "Citadel server established on {local_bind_addr:?}");
        } else {
            log::info!(target: "citadel", "Citadel client established")
        }

        let webtransport_routes = webtransport.routes;
        let startup = async {
            let client_config = match client_config {
                Some(config) => config,
                None => T::default_client_config().await?,
            };
            let client_config = match webtransport_routes {
                Some(routes) => T::with_webtransport_routes(client_config, routes)?,
                None => client_config,
            };
            let nat_type = T::identify_nat_type(stun_servers.clone()).await?;
            Ok::<_, io::Error>((client_config, nat_type))
        };
        // The node's own set, so the handshakes the listener spawns meanwhile carry on in it.
        let localset_opt = crate::proto::misc::threading::create_localset();
        let (startup, primary_socket) = match primary_socket {
            Some(listener) => {
                let (startup, listener) = crate::proto::misc::threading::run_in_localset(
                    localset_opt.as_ref(),
                    accept_during(listener, startup),
                )
                .await;
                (startup, Some(citadel_io::Mutex::new(listener)))
            }
            None => (startup.await, None),
        };
        let (client_config, nat_type) = startup?;

        let time_tracker = TimeTracker::new();
        let server_load = server_only_session_init_settings
            .as_ref()
            .and_then(|settings| {
                let limits = settings.limits.clone()?;
                Some(crate::proto::server_limits::ServerLoad::new(
                    limits,
                    settings.group_mail,
                    settings.group_log,
                ))
            });
        let session_manager = CitadelSessionManager::new(
            link_mode,
            direct_transports,
            local_node_type,
            to_kernel.clone(),
            account_manager.clone(),
            time_tracker,
            client_config.clone(),
            stun_servers.clone(),
            turn_servers,
            direct_path,
            max_security_level,
            revfs_keys,
            p2p_kex_identity,
            server_load,
            path_switch,
            turn_preference,
            path_ranking,
        );

        log::info!(target: "citadel", "Links: {:?}", session_manager.link_mode());

        let inner = CitadelNodeInner {
            underlying_proto,
            local_node_type,
            primary_socket,
            bind_address: bind_addr,
            to_kernel,
            session_manager,
            nat_type,
            client_config,
            server_only_session_init_settings,
        };

        Ok((Self::from(inner), localset_opt))
    }
}
