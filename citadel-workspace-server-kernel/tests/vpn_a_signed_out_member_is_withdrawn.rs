//! A member's agent has the workspace server confirm it to the computer it uses, and withdraws
//! that as it signs out (docs/plans/vpn/07 §7.10), end to end: the production server, the
//! member's agent with an unattended client file, and the computer as a node of the SDK that
//! reads what the server's `Hello`s tell it. A session that only drops is kept for ten minutes,
//! so a withdrawal within the test's time is the agent's own.
//!
//! Controls: do not wait for `Goodbye::heard` (kernel/requests/peer/disconnect.rs) → the
//! computer never hears the withdrawal; drop `confirm_me::ask` from `unattended/client.rs` → it
//! never hears the yes.
#![cfg(all(feature = "vpn", unix))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::vpn_startup::Peers;
use citadel_internal_service_test_common::stored_agent::{register_from_store, stored_agent};
use citadel_sdk::citadel_negotiation::{Hello, SettingId};
use citadel_sdk::prelude::SecBuffer;
use citadel_sdk::vpn::citadel_vpn::{AccountSays, VpnHelloBody, Word};
use common::production_server::{
    sign_in_dir, start_native_server_with_identity, test_identity_toml,
};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
use tokio::time::timeout;
use vpn_members::{agents, cid_of, hello, member, stay, EXIT, PASSWORD, WITHIN};
use vpn_workspace_exit_support::outage::client_of;
use vpn_workspace_exit_support::{exit_file, session_of, MemoryEgress};

const COMPUTER: &str = common::test_user!("xavier8w");
const MEMBER: &str = common::test_user!("mia8w");

/// The computer's `Hello`: an exit that has the server's words asked for.
fn computer_hello() -> Hello {
    let hello = hello(EXIT, Some("Frankfurt"));
    let said = hello.body(SettingId::VPN).expect("an offer");
    let body = VpnHelloBody {
        account: Some(AccountSays {
            round: 1,
            confirm_me_to: Default::default(),
            offered_in: vec![],
        }),
        ..VpnHelloBody::decode(said).expect("its own body")
    };
    hello.with_body(SettingId::VPN, body.encode())
}

async fn until(words: &mut UnboundedReceiver<Option<Word>>, want: Word) {
    let told = async { while words.recv().await.expect("the computer stays") != Some(want) {} };
    timeout(WITHIN, told)
        .await
        .unwrap_or_else(|_| panic!("the computer was not told {want:?}"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_that_signs_out_is_withdrawn_at_once() {
    citadel_logging::setup_log();
    let identity = test_identity_toml(&sign_in_dir());
    let addr = start_native_server_with_identity("", &identity).await;
    let password = || SecBuffer::from(PASSWORD.as_bytes().to_vec());
    let store = tempfile::tempdir().unwrap();
    register_from_store(store.path(), addr, MEMBER, password())
        .await
        .unwrap();
    let mia = cid_of(MEMBER);
    let (told, mut words) = unbounded_channel();
    member(
        addr,
        COMPUTER,
        computer_hello(),
        move |_conn, lane, tx, rx| async move {
            let _open = (tx, rx);
            let mut seen = 0;
            loop {
                let (count, hello) = lane.peer_hello_after(seen).await?;
                seen = count;
                let body = hello.body(SettingId::VPN).map(VpnHelloBody::decode);
                let Some(Ok(VpnHelloBody {
                    server: Some(says), ..
                })) = body
                else {
                    continue;
                };
                if told.send(says.confirmed.get(&mia).copied()).is_err() {
                    return stay().await;
                }
            }
        },
    );
    // Nobody asked: the computer is told of nobody.
    let first = timeout(WITHIN, words.recv()).await.expect("answered");
    assert_eq!(first, Some(None));

    let mut file = exit_file(addr, MEMBER, MemoryEgress::default());
    file.password = password();
    file.startup.exit = None;
    file.startup.peers = Peers::Named(vec![]);
    let no_helper = store.path().join("no-helper.sock");
    file.startup.client = Some(client_of(COMPUTER, no_helper));
    let (at, agent, _running) = stored_agent(store.path(), |s| s.with_vpn_startup(file))
        .await
        .unwrap();
    until(&mut words, Word::Yes { in_rooms: false }).await;

    let _ = timeout(WITHIN, session_of(&agent, MEMBER)).await;
    let page = agents::sign_in(at, addr, MEMBER).await.unwrap();
    page.sign_out().await.unwrap();
    until(&mut words, Word::Withdrawn).await;
}
