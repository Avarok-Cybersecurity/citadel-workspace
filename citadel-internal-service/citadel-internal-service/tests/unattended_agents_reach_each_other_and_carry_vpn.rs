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
    use crate::common::stored_agent::StoredAgent;
    use crate::common::unattended::{agent_of, cid_of, password, register, verification_of, WAIT};
    use crate::common::{server_info_skip_cert_verification, setup_log};
    use bytes::BytesMut;
    use citadel_internal_service::vpn_startup::{
        Account, ClientRole, Peers, Startup, Then, UnattendedVpn,
    };
    use citadel_internal_service_types::vpn::{VpnPath, VpnProfile, VpnRecordsChoice};
    use citadel_sdk::prelude::*;
    use citadel_sdk::vpn::citadel_vpn::{ClientChoices, OnAgentGone, SendThrough};
    use citadel_sdk::vpn::{MachineExit, Packet};
    use futures::{SinkExt, StreamExt};
    use std::error::Error;
    use std::path::{Path, PathBuf};
    use std::sync::Arc;
    use std::time::Duration;
    use tokio::sync::mpsc::unbounded_channel;
    use tokio::task::JoinHandle;
    use uuid::Uuid;

    const CLIENT: &str = "unattended.client";
    const EXIT: &str = "unattended.exit";

    fn startup(
        username: &str,
        server: &str,
        accept: Vec<String>,
        client: Option<ClientRole>,
    ) -> UnattendedVpn {
        let startup = Startup {
            account: Account {
                server: server.to_string(),
                username: username.to_string(),
                password_file: "/unused/the-test-passes-the-password".into(),
            },
            peers: Peers::Named(accept),
            client,
            exit: None,
            vpn_relay: Some(false),
        };
        UnattendedVpn {
            startup,
            password: password(username),
            egress: Arc::new(MachineExit),
            then: Then::Run,
            ended: Arc::new(|_| {}),
        }
    }

    /// The pair `service`'s session `me` holds for its one peer connection, once it does.
    async fn pair_of(
        service: &StoredAgent,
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

    /// The client on `stores.0` naming the exit on `stores.1` and nothing else, as the proof's
    /// files do: both reach each other through `server`, and a frame crosses each way. Each agent
    /// started is pushed to `running`, for the caller to stop however this ends.
    async fn reach_and_carry(
        server: &str,
        (client_name, exit_name): (&str, &str),
        stores: &(PathBuf, PathBuf),
        running: &mut Vec<JoinHandle<()>>,
    ) -> Result<(), Box<dyn Error>> {
        let checks = verification_of(server);
        let accept = vec![client_name.to_string()];
        let exit_file = startup(exit_name, server, accept, None);
        let (_, exit, exits) =
            agent_of(&stores.1, checks, |s| s.with_vpn_startup(exit_file)).await?;
        running.push(exits);
        let client_role = Some(ClientRole {
            exit: exit_name.into(),
            choices: ClientChoices {
                send_through: SendThrough::All,
                local_network: false,
                on_agent_gone: OnAgentGone::Restore,
                accept_overlap: false,
            },
            include_citadel: false,
            records: VpnRecordsChoice::ServerSetting,
            records_days_agreed: 0,
            profile: VpnProfile::Balanced,
            path: VpnPath::Automatic,
            // No helper here: the tunnel is not started, and the client's pair stays waiting.
            helper_socket: stores.0.join("no-helper.sock"),
        });
        let client_file = startup(client_name, server, vec![], client_role);
        let (_, client, clients) =
            agent_of(&stores.0, checks, |s| s.with_vpn_startup(client_file)).await?;
        running.push(clients);

        let (mut exit_in, mut exit_out) =
            tokio::time::timeout(WAIT, pair_of(&exit, exit_name)).await?;
        let (mut client_in, mut client_out) =
            tokio::time::timeout(WAIT, pair_of(&client, client_name)).await?;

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

    #[tokio::test(flavor = "multi_thread")]
    async fn the_client_reaches_its_exit_by_itself_and_a_frame_crosses_each_way(
    ) -> Result<(), Box<dyn Error>> {
        setup_log();
        let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
        tokio::task::spawn(server);
        let stores = tempfile_dirs();
        register(&stores.0, server_addr, CLIENT).await?;
        register(&stores.1, server_addr, EXIT).await?;
        let server = server_addr.to_string();
        reach_and_carry(&server, (CLIENT, EXIT), &stores, &mut Vec::new()).await
    }

    /// The whole of the proof's life against a server this build did not make (an older one, or a
    /// hosted workspace under `wrangler dev`): neither account exists, each is registered once,
    /// the pair carries, each signs in again with the account it holds, and both are deregistered.
    ///
    /// A `wss://` server's certificate must verify, and nothing here turns that off.
    ///
    /// ```text
    /// CITADEL_VPN_PROOF_SERVER=ws://localhost:8827/acme cargo test --features vpn \
    ///   --test integration a_server_of_another_build -- --ignored --nocapture
    /// ```
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs a Citadel server at CITADEL_VPN_PROOF_SERVER (host:port, or a ws:// or wss:// URL)"]
    async fn a_server_of_another_build_registers_carries_and_deregisters_both(
    ) -> Result<(), Box<dyn Error>> {
        setup_log();
        let server = std::env::var("CITADEL_VPN_PROOF_SERVER")
            .map_err(|_| "CITADEL_VPN_PROOF_SERVER must name the server")?;
        let run = &Uuid::new_v4().to_string()[..8];
        let (client, exit) = (format!("vpnproof-c-{run}"), format!("vpnproof-e-{run}"));
        let stores = tempfile_dirs();
        let mut carried = Ok(());
        for round in ["registered", "held"] {
            let mut running = Vec::new();
            carried = reach_and_carry(&server, (&client, &exit), &stores, &mut running).await;
            for agent in running {
                agent.abort();
                let _aborted = agent.await;
            }
            match &carried {
                Ok(()) => println!("CARRIED each way, both accounts {round}"),
                Err(why) => {
                    println!("NOT CARRIED, both accounts {round}: {why}");
                    break;
                }
            }
        }
        // Whatever happened, neither account is left on the server.
        for (store, name) in [(&stores.0, &client), (&stores.1, &exit)] {
            println!(
                "DEREGISTERED {name}: {:?}",
                deregisters(store, &server, name).await?
            );
            let again = deregisters(store, &server, name).await?;
            assert!(
                again.is_err_and(|why| why.contains("holds no account")),
                "{name}"
            );
        }
        carried
    }

    /// How the one-shot deregistration of `username` ended.
    async fn deregisters(
        store: &Path,
        server: &str,
        username: &str,
    ) -> Result<Result<(), String>, Box<dyn Error>> {
        let (ended_tx, mut ended) = unbounded_channel();
        let file = UnattendedVpn {
            then: Then::Deregister,
            ended: Arc::new(move |result| {
                let _ = ended_tx.send(result);
            }),
            ..startup(username, server, vec![], None)
        };
        let checks = verification_of(server);
        let (_, _service, running) = agent_of(store, checks, |s| s.with_vpn_startup(file)).await?;
        let ended = tokio::time::timeout(WAIT, ended.recv()).await?;
        running.abort();
        let _aborted = running.await;
        ended.ok_or_else(|| "the report was dropped".into())
    }

    fn tempfile_dirs() -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("citadel-unattended-{}", Uuid::new_v4()));
        (base.join("client"), base.join("exit"))
    }
}
