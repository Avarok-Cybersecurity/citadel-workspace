//! A page with no signed-in account ends the kill switch's block while the agent cannot write to
//! its store (docs/plans/vpn/24): the block ends, the answer says whether that lasts, and where it
//! does the agent that starts next, whose settings on disk still say that VPN is on, leaves it off.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`). There vpn-linux.yml and vpn-full-tunnel.yml run the shipped helper instead.
#![cfg(all(feature = "vpn", target_os = "macos"))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::SERVER_RECONNECT;
use citadel_sdk::vpn::citadel_vpn::{
    plan, ClientChoices, Grant, IpNet, OnAgentGone, SendThrough, VPN_MTU,
};
use citadel_vpn_helper_client::fdpass::{read_frame, write_frame};
use citadel_vpn_helper_client::wire::{decode, encode, Ended, Request, Response, Why};
use citadel_vpn_helper_client::HelperClient;
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use vpn_workspace_exit_support::member_machine::{helper, Helper};
use vpn_workspace_exit_support::not_saved::{
    put_at, stays_off_at_the_next_start, with_vpn_on, Unwritable,
};
use vpn_workspace_exit_support::outage::{Ground, Names};
use vpn_workspace_exit_support::person::nobody_signed_in;

const NAMES: Names = Names {
    admin: common::test_user!("olive8b"),
    exit: common::test_user!("xavier8b"),
    member: common::test_user!("mia8b"),
};
const ANSWERS_WITHIN: Duration = Duration::from_secs(20);

/// A helper that blocks for a tunnel whose agent went away.
fn blocking() -> Helper {
    let grant = Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: None,
        routes: vec![IpNet::new("0.0.0.0".parse().unwrap(), 0).unwrap()],
        resolvers: vec!["10.77.0.1".parse().unwrap()],
        mtu: VPN_MTU,
        round: 0,
        records: citadel_sdk::vpn::citadel_vpn::Records::Counts,
    };
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: false,
        on_agent_gone: OnAgentGone::Hold,
        accept_overlap: false,
    };
    let helper = helper();
    let mut client = HelperClient::connect(&helper.socket, ANSWERS_WITHIN).unwrap();
    let plan = plan(&grant, &choices, &[]).unwrap();
    client.apply(1, &plan, vec![]).unwrap();
    drop(client);
    assert!(helper.machine.recorded().rules.is_some(), "it blocks");
    helper
}

#[tokio::test(flavor = "multi_thread")]
async fn a_block_ended_without_being_saved_leaves_vpn_off_at_the_next_start() {
    citadel_logging::setup_log();
    let ground = Ground::ready(&NAMES, SERVER_RECONNECT).await;
    let (person, _exit) = with_vpn_on(&ground, &NAMES).await;
    person.leaves().await;
    // The machine after its restart: nothing of the first agent's reaches this helper.
    let helper = blocking();
    let store = ground.stores.1.path();
    let mut page = nobody_signed_in(store, helper.socket.clone()).await;

    let unwritable = Unwritable::of(store);
    let block = page.ends_the_block().await;
    assert_eq!((block.blocked, block.may_come_back), (false, false));
    let left = helper.machine.recorded();
    assert_eq!((left.rules, left.device), (None, None), "put back");
    page.leaves().await;
    drop(unwritable);

    stays_off_at_the_next_start(&ground, &NAMES, &helper).await;
}

/// What was asked of the helper besides its greeting.
type Asked = Arc<Mutex<Vec<Request>>>;

/// A helper that blocks until it is stopped, and says from then on whether it has that `on_disk`.
fn helper_with_its_note(socket: &Path, on_disk: bool) -> Asked {
    let asked = Asked::default();
    let (listener, seen) = (UnixListener::bind(socket).unwrap(), asked.clone());
    std::thread::spawn(move || {
        for agent in listener.incoming().map_while(Result::ok) {
            while let Ok((frame, _)) = read_frame(&agent) {
                let stopped = seen.lock().unwrap().contains(&Request::Stop);
                let answer = match decode(&frame) {
                    Ok(Request::Hello { protocol }) => Response::Welcome {
                        protocol,
                        blocking: !stopped,
                        ended: stopped.then_some(Ended {
                            tunnel: 7,
                            why: Why::TurnedOff,
                            secs_ago: 0,
                            on_disk,
                        }),
                    },
                    Ok(other) => {
                        let stops = other == Request::Stop;
                        seen.lock().unwrap().push(other);
                        match stops {
                            true => Response::Stopped,
                            false => Response::Heard,
                        }
                    }
                    Err(_) => break,
                };
                let _gone = write_frame(&agent, &encode(&answer), None);
            }
        }
    });
    asked
}

#[tokio::test(flavor = "multi_thread")]
async fn an_ended_block_that_is_on_no_disk_may_come_back_and_the_page_is_told() {
    citadel_logging::setup_log();
    for (saves, on_disk, may_come_back) in [
        (true, false, false),
        (false, true, false),
        (false, false, true),
    ] {
        let (store, run) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let socket = run.path().join("helper.sock");
        let asked = helper_with_its_note(&socket, on_disk);
        let mut page = nobody_signed_in(store.path(), socket).await;
        let unwritable = (!saves).then(|| Unwritable::of(store.path()));
        let block = page.ends_the_block().await;
        let what = format!("saves: {saves}, on disk: {on_disk}");
        assert_eq!(
            (block.blocked, block.may_come_back),
            (false, may_come_back),
            "{what}"
        );
        let heard = Request::EndHeard { tunnel: 7 };
        let forgets = asked.lock().unwrap().contains(&heard);
        assert_eq!(
            forgets, saves,
            "the helper forgets only what is saved: {what}"
        );
        page.leaves().await;
        drop(unwritable);
    }
}

/// The tests of this file share a process, and with it the numbers of its open files.
#[test]
fn a_store_made_writable_again_leaves_a_number_that_is_a_connection_by_now() {
    let store = tempfile::tempdir().unwrap();
    let mut held = std::fs::File::create(store.path().join("record")).unwrap();
    let unwritable = Unwritable::of(store.path());
    let (connection, mut far_end) = UnixStream::pair().unwrap();
    put_at(&connection, held.as_raw_fd());
    drop((unwritable, connection));

    held.write_all(b"heard").unwrap();
    drop(held);
    let mut heard = String::new();
    far_end.read_to_string(&mut heard).unwrap();
    assert_eq!(heard, "heard");
}
