//! The requests that start a session: each spawned, so one slow or unreachable server never
//! holds up the requests queued behind it.

use super::outbound_shared::{run_initiated, OutboundContext};
use super::*;

impl<R: Ratchet, T: PlatformOps> OutboundContext<'_, R, T> {
    pub(super) fn register(
        self,
        request: RegisterToHypernode,
        ticket_id: Ticket,
        request_cid: Option<u64>,
    ) {
        let OutboundContext {
            local_node_type,
            session_manager,
            listener_underlying_proto,
            local_nat_type,
            default_client_config,
            to_kernel_tx,
            in_flight_connects,
        } = self;
        let RegisterToHypernode {
            remote_addr: peer_addr,
            proposed_credentials: credentials,
            static_security_settings: security_settings,
            session_password,
            endpoint,
            password,
            cert_verification,
            admission,
            recovery_domain,
        } = request;
        let (session_manager, local_nat_type, listener_underlying_proto) = (
            session_manager.clone(),
            local_nat_type.clone(),
            listener_underlying_proto.clone(),
        );
        let (default_client_config, to_kernel_tx) =
            (default_client_config.clone(), to_kernel_tx.clone());
        let mut in_flight = in_flight_connects.register(ticket_id);
        // Spawned, so one slow or unreachable server never holds up the requests
        // queued behind it.
        spawn!(async move {
            let initiate = session_manager.initiate_connection(
                local_node_type,
                local_nat_type,
                HdpSessionInitMode::Register(
                    peer_addr,
                    credentials,
                    endpoint,
                    password,
                    admission.map(AdmissionToken::new),
                    recovery_domain,
                ),
                ticket_id,
                None,
                listener_underlying_proto,
                None,
                None,
                security_settings,
                &default_client_config,
                cert_verification,
                session_password,
            );
            let Some(initiated) = until_aborted(&mut in_flight, initiate).await else {
                return;
            };
            run_initiated(initiated, &to_kernel_tx, ticket_id, request_cid).await
        });
    }

    pub(super) fn new_device(
        self,
        request: NodeRequest,
        ticket_id: Ticket,
        request_cid: Option<u64>,
    ) {
        let OutboundContext {
            local_node_type,
            session_manager,
            listener_underlying_proto,
            local_nat_type,
            default_client_config,
            to_kernel_tx,
            in_flight_connects,
        } = self;
        let Some(NewDevice {
            remote_addr: peer_addr,
            endpoint,
            static_security_settings: security_settings,
            session_password,
            cert_verification,
            ask,
        }) = request.into_new_device()
        else {
            unreachable!("matched as a new device's request")
        };
        let (session_manager, local_nat_type, listener_underlying_proto) = (
            session_manager.clone(),
            local_nat_type.clone(),
            listener_underlying_proto.clone(),
        );
        let (default_client_config, to_kernel_tx) =
            (default_client_config.clone(), to_kernel_tx.clone());
        // As a registration: a new device whose caller stopped waiting is aborted.
        let mut in_flight = in_flight_connects.register(ticket_id);
        spawn!(async move {
            let initiate = session_manager.initiate_connection(
                local_node_type,
                local_nat_type,
                HdpSessionInitMode::NewDevice(peer_addr, endpoint, ask),
                ticket_id,
                None,
                listener_underlying_proto,
                None,
                None,
                security_settings,
                &default_client_config,
                cert_verification,
                session_password,
            );
            let Some(initiated) = until_aborted(&mut in_flight, initiate).await else {
                return;
            };
            run_initiated(initiated, &to_kernel_tx, ticket_id, request_cid).await
        });
    }

    pub(super) fn connect(
        self,
        request: ConnectToHypernode,
        ticket_id: Ticket,
        request_cid: Option<u64>,
    ) {
        let OutboundContext {
            local_node_type,
            session_manager,
            listener_underlying_proto,
            local_nat_type,
            default_client_config,
            to_kernel_tx,
            in_flight_connects,
        } = self;
        let ConnectToHypernode {
            auth_request: authentication_request,
            connect_mode,
            udp_mode,
            keep_alive_timeout,
            session_security_settings: security_settings,
            session_password,
            cert_verification,
        } = request;
        let (session_manager, local_nat_type, listener_underlying_proto) = (
            session_manager.clone(),
            local_nat_type.clone(),
            listener_underlying_proto.clone(),
        );
        let (default_client_config, to_kernel_tx) =
            (default_client_config.clone(), to_kernel_tx.clone());
        let mut in_flight = in_flight_connects.register(ticket_id);
        // Spawned, so one slow or unreachable server never holds up the requests
        // queued behind it.
        spawn!(async move {
            let initiate = session_manager.initiate_connection(
                local_node_type,
                local_nat_type,
                HdpSessionInitMode::Connect(authentication_request),
                ticket_id,
                Some(connect_mode),
                listener_underlying_proto,
                Some(udp_mode),
                keep_alive_timeout.map(|val| (val as i64) * 1_000_000_000),
                security_settings,
                &default_client_config,
                cert_verification,
                session_password,
            );
            let Some(initiated) = until_aborted(&mut in_flight, initiate).await else {
                return;
            };
            run_initiated(initiated, &to_kernel_tx, ticket_id, request_cid).await
        });
    }
}
