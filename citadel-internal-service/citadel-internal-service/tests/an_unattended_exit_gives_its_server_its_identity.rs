//! An exit run from a start-up file gives the workspace server its account's identity key by
//! itself: the server advertises an exit to members only with the fingerprint of that key.

use crate::restart::{listener, stop, Host};
use citadel_internal_service::vpn_startup::{parse, Then, UnattendedVpn};
use citadel_internal_service_test_common as common;
use citadel_sdk::vpn::MachineExit;
use common::unattended::{agent, cid_of, password, WAIT};
use std::error::Error;
use std::sync::Arc;
use std::time::Duration;

const EXIT: &str = "advertised.exit";

/// The file the renderer writes for an exit. Its egress needs Linux and root, and what the server
/// is given needs neither.
const FILE: &str = include_str!("../../../deploy/turn/test/vpn-proof-startup-exit.toml");

#[tokio::test(flavor = "multi_thread")]
async fn the_server_holds_the_exits_identity_with_no_request_from_a_window(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, addr) = Host::new().start(listener()?);
    let mut startup = parse(FILE)?;
    startup.account.server = addr.to_string();
    startup.account.username = EXIT.to_string();
    let file = UnattendedVpn {
        startup,
        password: password(EXIT),
        egress: Arc::new(MachineExit),
        then: Then::Run,
        ended: Arc::new(|_| {}),
    };
    let store = tempfile::tempdir()?;
    let (_, service, _running) = agent(store.path(), |agent| agent.with_vpn_startup(file)).await?;
    let until = tokio::time::Instant::now() + WAIT;
    let mut signed_in = None;
    let mut given = None;
    while given.is_none() && tokio::time::Instant::now() < until {
        tokio::time::sleep(Duration::from_millis(100)).await;
        signed_in = signed_in.or(cid_of(&service, EXIT));
        if let Some(cid) = signed_in {
            given = server.identity_of(cid).await?;
        }
    }
    assert!(signed_in.is_some(), "the exit signed in");
    assert!(given.is_some(), "the server holds the exit's identity key");
    stop(server).await;
    Ok(())
}
