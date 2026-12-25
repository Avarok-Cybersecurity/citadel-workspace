//! Two agents, each started with an unattended start-up file (kernel/vpn/unattended): a client
//! naming the other's account as its exit, and a peer accepting the client's account. With no
//! window and no request from the test, each signs in, the client registers to and connects the
//! exit with UDP, the accepting side answers, and a VPN frame crosses each way between the pairs
//! both connections' taps hold (the ends an exit serves and a client's tunnel takes).
//!
//! Control: answer every register with a refusal in `unattended/answer.rs` -> the client never
//! reaches the exit and no pair arrives.

#[cfg(all(test, feature = "vpn"))]
mod tests {
    use crate::common::node_settings::TestNode;
    use crate::common::{
        get_free_port, open_localhost_connection, server_info_skip_cert_verification, setup_log,
        test_launcher, test_stun_servers, test_tenant_hosts, test_transfers, TestService,
        TEST_SERVER_CERTIFICATE,
    };
    use bytes::BytesMut;
    use citadel_internal_service::vpn_startup::{
        Account, ClientRole, Peers, Role, Startup, UnattendedVpn,
    };
    use citadel_internal_service_types::vpn::{VpnPath, VpnProfile};
    use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
    use citadel_sdk::prelude::*;
    use citadel_sdk::vpn::citadel_vpn::{ClientChoices, OnAgentGone, SendThrough};
    use citadel_sdk::vpn::Packet;
    use futures::{SinkExt, StreamExt};
    use std::error::Error;
    use std::net::SocketAddr;
    use std::path::Path;
    use std::time::Duration;
    use uuid::Uuid;

    const WAIT: Duration = Duration::from_secs(90);
    const CLIENT: &str = "unattended.client";
    const EXIT: &str = "unattended.exit";

    fn password(username: &str) -> SecBuffer {
        SecBuffer::from(format!("secret of {username}").into_bytes())
    }

    /// An agent on its own filesystem store at `store`, configured by `configure`.
    async fn agent(
        store: &Path,
        configure: impl FnOnce(TestService) -> TestService,
    ) -> Result<(SocketAddr, TestService, tokio::task::JoinHandle<()>), Box<dyn Error>> {
        let addr: SocketAddr = format!("127.0.0.1:{}", get_free_port()).parse()?;
        let service = configure(
            TestService::new_tcp(
                addr,
                citadel_internal_service::SERVER_RECONNECT,
                test_transfers(),
                test_launcher(),
                TEST_SERVER_CERTIFICATE,
                test_tenant_hosts(),
            )
            .await?,
        );
        let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
        let node = test_stun_servers()
            .apply(&mut NodeBuilder::default())
            .with_direct_path(DirectPathPolicy::CONSERVATIVE)
            .with_backend(backend.clone())
            .with_node_type(NodeType::Peer)
            .with_insecure_skip_cert_verification()
            // The same vault across the restart: the account registered first opens after.
            .as_restartable_test_agent(&service, &backend)
            .build(service.clone())?;
        let running = tokio::task::spawn(async move {
            let _ended = node.await;
        });
        tokio::time::sleep(Duration::from_millis(1000)).await;
        Ok((addr, service, running))
    }

    /// `username` registered from an agent on `store`, which then stops: the account is the
    /// store's, as an installed agent's is.
    async fn register(
        store: &Path,
        server: SocketAddr,
        username: &str,
    ) -> Result<(), Box<dyn Error>> {
        let (addr, _service, running) = agent(store, |service| service).await?;
        let (tx, mut rx) = open_localhost_connection(addr).await?;
        tx.send(InternalServiceRequest::Register {
            request_id: Uuid::new_v4(),
            server_addr: server.to_string(),
            full_name: username.to_string(),
            username: username.to_string(),
            proposed_password: password(username),
            session_security_settings: default_session_security_settings(),
            connect_after_register: false,
            server_password: None,
            admission_token: None,
            resume_lifetime_s: None,
        })?;
        loop {
            match tokio::time::timeout(WAIT, rx.recv())
                .await?
                .ok_or("closed")?
            {
                InternalServiceResponse::RegisterSuccess(_) => break,
                InternalServiceResponse::ServiceConnectionAccepted(_) => {}
                other => return Err(format!("{username} was not registered: {other:?}").into()),
            }
        }
        running.abort();
        Ok(())
    }

    fn startup(
        username: &str,
        server: SocketAddr,
        accept: Vec<String>,
        role: Role,
    ) -> UnattendedVpn {
        let startup = Startup {
            account: Account {
                server: server.to_string(),
                username: username.to_string(),
                password_file: "/unused/the-test-passes-the-password".into(),
            },
            peers: Peers::Named(accept),
            role,
            vpn_relay: Some(false),
        };
        UnattendedVpn {
            startup,
            password: password(username),
        }
    }

    fn cid_of(service: &TestService, username: &str) -> Option<u64> {
        let sessions = service.server_connection_map.read();
        sessions
            .iter()
            .find(|(_, conn)| conn.username == username)
            .map(|(cid, _)| *cid)
    }

    /// The pair `service`'s session `me` holds for its one peer connection, once it does.
    async fn pair_of(
        service: &TestService,
        me: &str,
    ) -> (
        citadel_sdk::vpn::VpnPacketSource,
        citadel_sdk::vpn::VpnPacketSink,
    ) {
        loop {
            if let Some(mine) = cid_of(service, me) {
                let peers: Vec<u64> = service.server_connection_map.read()[&mine]
                    .peers
                    .keys()
                    .copied()
                    .collect();
                for peer in peers {
                    if let Some(pair) = service.take_vpn_datagrams_of(mine, peer) {
                        return pair;
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_client_reaches_its_exit_by_itself_and_a_frame_crosses_each_way(
    ) -> Result<(), Box<dyn Error>> {
        setup_log();
        let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
        tokio::task::spawn(server);
        let stores = tempfile_dirs();
        register(&stores.0, server_addr, CLIENT).await?;
        register(&stores.1, server_addr, EXIT).await?;

        let exit_file = startup(EXIT, server_addr, vec![CLIENT.into()], Role::RelayOnly);
        let (_, exit, _exit_running) = agent(&stores.1, |s| s.with_vpn_startup(exit_file)).await?;
        let client_role = Role::Client(ClientRole {
            exit: EXIT.into(),
            choices: ClientChoices {
                send_through: SendThrough::All,
                local_network: false,
                on_agent_gone: OnAgentGone::Restore,
                accept_overlap: false,
            },
            profile: VpnProfile::Balanced,
            path: VpnPath::Automatic,
            // No helper here: the tunnel is not started, and the client's pair stays waiting.
            helper_socket: stores.0.join("no-helper.sock"),
        });
        let client_file = startup(CLIENT, server_addr, vec![], client_role);
        let (_, client, _client_running) =
            agent(&stores.0, |s| s.with_vpn_startup(client_file)).await?;

        let (mut exit_in, mut exit_out) = tokio::time::timeout(WAIT, pair_of(&exit, EXIT)).await?;
        let (mut client_in, mut client_out) =
            tokio::time::timeout(WAIT, pair_of(&client, CLIENT)).await?;

        for (from, to, frame) in [
            (&mut client_out, &mut exit_in, "client to exit"),
            (&mut exit_out, &mut client_in, "exit to client"),
        ] {
            let arrived = tokio::time::timeout(WAIT, async {
                loop {
                    from.send(Packet(BytesMut::from(frame.as_bytes()))).await?;
                    if let Ok(Some(got)) =
                        tokio::time::timeout(Duration::from_millis(200), to.next()).await
                    {
                        return Ok::<_, Box<dyn Error>>(got?);
                    }
                }
            })
            .await??;
            assert_eq!(&arrived.0[..], frame.as_bytes());
        }
        Ok(())
    }

    fn tempfile_dirs() -> (std::path::PathBuf, std::path::PathBuf) {
        let base = std::env::temp_dir().join(format!("citadel-unattended-{}", Uuid::new_v4()));
        (base.join("client"), base.join("exit"))
    }
}
