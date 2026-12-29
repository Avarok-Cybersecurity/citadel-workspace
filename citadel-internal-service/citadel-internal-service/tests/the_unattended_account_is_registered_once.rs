//! An unattended agent (kernel/vpn/unattended/account.rs) whose store holds no account of the
//! start-up file's name registers it once, through the handler a window's registration takes,
//! and signs in; one whose store holds it only signs in; a refused registration ends the run
//! with the server's reason; and `Then::Deregister` removes the account from the server and the
//! store, never registering it.
//!
//! Controls (each fails a test here): treat `SignedIn::NotHeld` as a refusal -> the fresh store
//! never signs in; register before the first sign-in -> a held account is refused as taken;
//! answer the deregistration `Ok(())` without asking -> the store still holds the account.

#[cfg(all(test, feature = "vpn"))]
mod tests {
    use crate::common::stored_agent::StoredAgent;
    use crate::common::unattended::{agent, cid_of, password, register, WAIT};
    use crate::common::{
        server_info_skip_cert_verification, server_info_skip_cert_verification_with_password,
        setup_log,
    };
    use citadel_internal_service::vpn_startup::{Account, Peers, Startup, Then, UnattendedVpn};
    use citadel_sdk::prelude::*;
    use citadel_sdk::vpn::MachineExit;
    use std::error::Error;
    use std::net::SocketAddr;
    use std::path::{Path, PathBuf};
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
    use uuid::Uuid;

    const USER: &str = "unattended.once";

    /// The start-up file's account, for `then`, and where the end of its run is reported.
    fn unattended(
        server: SocketAddr,
        then: Then,
    ) -> (UnattendedVpn, UnboundedReceiver<Result<(), String>>) {
        let (ended_tx, ended) = unbounded_channel();
        let startup = Startup {
            account: Account {
                server: server.to_string(),
                username: USER.to_string(),
                password_file: "/unused/the-test-passes-the-password".into(),
            },
            peers: Peers::Named(vec![]),
            client: None,
            exit: None,
            vpn_relay: Some(false),
        };
        let unattended = UnattendedVpn {
            startup,
            password: password(USER),
            egress: std::sync::Arc::new(MachineExit),
            then,
            ended: std::sync::Arc::new(move |result| {
                let _ = ended_tx.send(result);
            }),
        };
        (unattended, ended)
    }

    /// The unattended run on `store` signed in, or the reason it ended first.
    async fn signs_in(store: &Path, server: SocketAddr) -> Result<(StoredAgent, u64), String> {
        let (file, mut ended) = unattended(server, Then::Run);
        let (_, service, _running) = agent(store, |s| s.with_vpn_startup(file))
            .await
            .map_err(|e| e.to_string())?;
        let signed_in = async {
            loop {
                if let Some(cid) = cid_of(&service, USER) {
                    return cid;
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
        };
        tokio::select! {
            cid = signed_in => Ok((service, cid)),
            why = ended.recv() => Err(format!("the run ended before signing in: {why:?}")),
            _ = tokio::time::sleep(WAIT) => Err(format!("not signed in within {WAIT:?}")),
        }
    }

    /// How the one-shot deregistration on `store` ended.
    async fn deregisters(store: &Path, server: SocketAddr) -> Result<(), String> {
        let (file, mut ended) = unattended(server, Then::Deregister);
        let (_, _service, running) = agent(store, |s| s.with_vpn_startup(file))
            .await
            .map_err(|e| e.to_string())?;
        let ended = tokio::time::timeout(WAIT, ended.recv())
            .await
            .map_err(|_| "the deregistration did not end".to_string())?
            .ok_or("the report was dropped")?;
        running.abort();
        ended
    }

    fn store() -> PathBuf {
        std::env::temp_dir().join(format!("citadel-unattended-once-{}", Uuid::new_v4()))
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_account_the_store_does_not_hold_is_registered_then_signed_in(
    ) -> Result<(), Box<dyn Error>> {
        setup_log();
        let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
        tokio::task::spawn(server);
        let (_service, cid) = signs_in(&store(), server_addr).await?;
        assert_ne!(cid, 0);
        Ok(())
    }

    /// Registered elsewhere first: a second registration of the name is refused by the server,
    /// so a run that tried one would never sign in.
    #[tokio::test(flavor = "multi_thread")]
    async fn an_account_the_store_holds_only_signs_in() -> Result<(), Box<dyn Error>> {
        setup_log();
        let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
        tokio::task::spawn(server);
        let store = store();
        register(&store, server_addr, USER).await?;
        signs_in(&store, server_addr).await?;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_refused_registration_ends_the_run_with_the_servers_reason(
    ) -> Result<(), Box<dyn Error>> {
        setup_log();
        let (server, server_addr) = server_info_skip_cert_verification_with_password::<
            StackedRatchet,
        >(PreSharedKey::from("only with this".as_bytes()));
        tokio::task::spawn(server);
        let refused = signs_in(&store(), server_addr)
            .await
            .err()
            .ok_or("signed in without the server's password")?;
        assert!(
            refused.contains(&format!("registering {USER} was refused")),
            "{refused}"
        );
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_deregistration_frees_the_name_and_never_registers() -> Result<(), Box<dyn Error>> {
        setup_log();
        let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
        tokio::task::spawn(server);
        let store = store();
        register(&store, server_addr, USER).await?;
        deregisters(&store, server_addr).await?;
        let again = deregisters(&store, server_addr).await.err();
        let again = again.ok_or("a store that held nothing deregistered something")?;
        assert!(again.contains("holds no account"), "{again}");
        // The server let the name go: another store may register it.
        register(&self::store(), server_addr, USER).await?;
        Ok(())
    }
}
