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
    use crate::common::stored_agent::{register_from_store, stored_agent as agent};
    use crate::common::{server_info_skip_cert_verification, setup_log, TestService};
    use bytes::BytesMut;
    use citadel_internal_service::vpn_startup::{
        Account, ClientRole, MachineExit, Peers, Role, Startup, UnattendedVpn,
    };
    use citadel_internal_service_types::vpn::{VpnPath, VpnProfile};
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

    async fn register(
        store: &Path,
        server: SocketAddr,
        username: &str,
    ) -> Result<(), Box<dyn Error>> {
        register_from_store(store, server, username, password(username)).await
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
            egress: std::sync::Arc::new(MachineExit),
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
