//! The person turned the VPN off outside the agent, and the agent starts with a start-up file
//! that asks for it (docs/plans/vpn/24): the helper greets with that end, so no tunnel is made,
//! the helper is asked for nothing, and the log says why. With no such end the same start makes
//! its tunnel, and so it does after the helper took an agent for dead: the log says that, and the
//! helper is told that it is known. Each is said once, whichever of the agent's first three looks
//! the helper answers "busy": one before it signs in, then two at the same time. Each start is a
//! process of its own, whose log is read: the tests of one process share a log.

use crate::common::stored_agent::StoredAgent;
use crate::common::unattended::{agent_of, cid_of, password, register, WAIT};
use crate::common::{server_info_skip_cert_verification, setup_log, TEST_SERVER_CERTIFICATE};
use citadel_internal_service::vpn_startup::{
    Account, ClientRole, Peers, Startup, Then, UnattendedVpn,
};
use citadel_internal_service_types::vpn::{VpnPath, VpnProfile, VpnRecordsChoice};
use citadel_sdk::prelude::*;
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, OnAgentGone, SendThrough};
use citadel_vpn_helper_client::fdpass::{read_frame, write_frame};
use citadel_vpn_helper_client::wire::{decode, encode, Ended, Refusal, Request, Response, Why};
use std::error::Error;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use uuid::Uuid;

const CLIENT: &str = "stays.off.client";
const EXIT: &str = "stays.off.exit";
/// Set in the process that starts the agent: how its VPN ended before.
const ENDED: &str = "CITADEL_TEST_HOW_THE_VPN_ENDED";
const BY_HAND: &str = "by hand";
const BY_HAND_FIRST_BUSY: &str = "by hand, busy at the first look";
const BY_HAND_SECOND_BUSY: &str = "by hand, busy at the second look";
const BY_HAND_THIRD_BUSY: &str = "by hand, busy at the third look";
const TAKEN_FOR_DEAD: &str = "taken for dead";
const FIRST_BUSY: &str = "taken for dead, busy at the first look";
const SECOND_BUSY: &str = "taken for dead, busy at the second look";
const THIRD_BUSY: &str = "taken for dead, busy at the third look";
const NOT: &str = "not";
const HERE: &str = concat!(
    module_path!(),
    "::a_start_after_a_turn_off_by_hand_makes_no_tunnel"
);

fn by_hand(how: &str) -> bool {
    how.starts_with(BY_HAND)
}

/// What was asked of the helper but its greeting, and how often it greeted.
type Asked = Arc<Mutex<(Vec<Request>, usize)>>;

/// A helper that keeps `ended` for the agent, as the real one does until it is said to be known.
/// It is busy with another caller at its `busy_at`th greeting.
fn helper(socket: &Path, mut ended: Option<Ended>, busy_at: Option<usize>) -> Asked {
    let asked = Asked::default();
    let (listener, seen) = (UnixListener::bind(socket).unwrap(), asked.clone());
    std::thread::spawn(move || {
        for agent in listener.incoming().map_while(Result::ok) {
            while let Ok((frame, _)) = read_frame(&agent) {
                match decode(&frame) {
                    Ok(Request::Hello { protocol }) => {
                        let greeting = {
                            let mut seen = seen.lock().unwrap();
                            seen.1 += 1;
                            seen.1
                        };
                        if busy_at == Some(greeting) {
                            let busy = Response::Refused(Refusal::Busy);
                            let _gone = write_frame(&agent, &encode(&busy), None);
                            break;
                        }
                        let welcome = Response::Welcome {
                            protocol,
                            blocking: false,
                            ended,
                        };
                        let _gone = write_frame(&agent, &encode(&welcome), None);
                    }
                    Ok(other) => {
                        if matches!(other, Request::EndHeard { .. }) {
                            ended = None;
                            let _gone = write_frame(&agent, &encode(&Response::Heard), None);
                        }
                        seen.lock().unwrap().0.push(other);
                    }
                    Err(_) => break,
                }
            }
        }
    });
    asked
}

fn file(
    username: &str,
    server: &str,
    peers: Vec<String>,
    client: Option<ClientRole>,
) -> UnattendedVpn {
    UnattendedVpn {
        startup: Startup {
            account: Account {
                server: server.into(),
                username: username.into(),
                password_file: "/unused/the-test-passes-the-password".into(),
            },
            peers: Peers::Named(peers),
            client,
            exit: None,
            vpn_relay: Some(false),
        },
        password: password(username),
        egress: Arc::new(citadel_sdk::vpn::MachineExit),
        then: Then::Run,
        ended: Arc::new(|_| {}),
    }
}

fn client_role(socket: PathBuf) -> Option<ClientRole> {
    Some(ClientRole {
        exit: EXIT.into(),
        choices: ClientChoices {
            send_through: SendThrough::All,
            local_network: false,
            on_agent_gone: OnAgentGone::Hold,
            accept_overlap: false,
        },
        include_citadel: false,
        records: VpnRecordsChoice::ServerSetting,
        records_days_agreed: 0,
        profile: VpnProfile::Balanced,
        path: VpnPath::Automatic,
        helper_socket: socket,
    })
}

async fn until(what: &str, holds: impl Fn() -> bool) {
    let waits = async {
        while !holds() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    };
    tokio::time::timeout(WAIT, waits).await.expect(what);
}

fn has_a_tunnel(client: &StoredAgent) -> bool {
    cid_of(client, CLIENT).is_some_and(|cid| client.vpn_block_of(cid).is_some())
}

/// The agent of this process: it makes its tunnel unless the VPN was ended by hand.
async fn starts(how: &str) -> Result<(), Box<dyn Error>> {
    setup_log();
    let (server, address) = server_info_skip_cert_verification::<StackedRatchet>();
    tokio::spawn(server);
    let base = std::env::temp_dir().join(format!("cis-off-{}", &Uuid::new_v4().to_string()[..8]));
    let (mine, theirs) = (base.join("c"), base.join("e"));
    register(&mine, address, CLIENT).await?;
    register(&theirs, address, EXIT).await?;
    let why = match how {
        _ if by_hand(how) => Some(Why::TurnedOff),
        NOT => None,
        _ => Some(Why::AgentSilent),
    };
    let busy_at = match how {
        FIRST_BUSY | BY_HAND_FIRST_BUSY => Some(1),
        SECOND_BUSY | BY_HAND_SECOND_BUSY => Some(2),
        THIRD_BUSY | BY_HAND_THIRD_BUSY => Some(3),
        _ => None,
    };
    let ended = why.map(|why| Ended {
        tunnel: 7,
        why,
        secs_ago: 60,
        on_disk: true,
    });
    let socket = base.join("h.sock");
    let asked = helper(&socket, ended, busy_at);
    let server = address.to_string();
    let exit_file = file(EXIT, &server, vec![CLIENT.into()], None);
    let (_, _exit, _exits) = agent_of(&theirs, TEST_SERVER_CERTIFICATE, |s| {
        s.with_vpn_startup(exit_file)
    })
    .await?;
    let mine_file = file(CLIENT, &server, vec![], client_role(socket.clone()));
    let (_, client, _clients) = agent_of(&mine, TEST_SERVER_CERTIFICATE, |s| {
        s.with_vpn_startup(mine_file).with_vpn_helper(socket)
    })
    .await?;
    match how {
        _ if by_hand(how) => {
            // It asks the helper three times as it starts, and again once its exit is reached.
            until("the helper was asked again", || {
                asked.lock().unwrap().1 >= 4
            })
            .await;
            tokio::time::sleep(Duration::from_secs(3)).await;
            assert!(!has_a_tunnel(&client), "a tunnel was made");
            assert_eq!(asked.lock().unwrap().0, [], "asked of the helper");
        }
        _ => {
            until("the file's tunnel is made", || has_a_tunnel(&client)).await;
            let known = |one: &&Request| matches!(one, Request::EndHeard { tunnel: 7 });
            let told = asked.lock().unwrap().0.iter().any(|one| known(&one));
            assert_eq!(told, how != NOT, "told that it is known");
        }
    }
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_start_after_a_turn_off_by_hand_makes_no_tunnel() -> Result<(), Box<dyn Error>> {
    if let Ok(how) = std::env::var(ENDED) {
        return starts(&how).await;
    }
    // The test harness names a test without its crate.
    let (_, name) = HERE.split_once("::").expect("in a module");
    for how in [
        BY_HAND,
        BY_HAND_FIRST_BUSY,
        BY_HAND_SECOND_BUSY,
        BY_HAND_THIRD_BUSY,
        TAKEN_FOR_DEAD,
        FIRST_BUSY,
        SECOND_BUSY,
        THIRD_BUSY,
        NOT,
    ] {
        let ran = tokio::process::Command::new(std::env::current_exe()?)
            .args(["--exact", name, "--nocapture"])
            .env(ENDED, how)
            .env("RUST_LOG", "citadel=info")
            .output()
            .await?;
        let log = String::from_utf8_lossy(&ran.stdout);
        let end: Vec<&str> = log.lines().rev().take(40).collect();
        assert!(ran.status.success(), "ended {how}: {end:#?}");
        assert!(log.contains("1 passed"), "{name} did not run");
        for line in [
            "VPN stays off: it was turned off",
            "no tunnel is made: VPN was turned off",
        ] {
            let said = log.matches(line).count();
            assert_eq!(said, usize::from(by_hand(how)), "{line}: {how}");
        }
        let may_block = "stays blocked until the VPN is back or somebody runs";
        assert_eq!(log.matches(may_block).count(), 1, "ended {how}");
        let said = log.matches("what was in force ended").count();
        assert_eq!(
            said,
            usize::from(!by_hand(how) && how != NOT),
            "ended {how}"
        );
    }
    Ok(())
}
