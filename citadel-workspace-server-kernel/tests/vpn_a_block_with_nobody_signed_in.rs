//! The kill switch's block with nobody signed in, as after the computer restarted (docs/plans/vpn/24): a page that knows no account sees the block and ends it, and a block that ends by its
//! own clock is told to the person. The agent is the installed one with an empty store; its
//! helper is the shipped service over a recorded machine, left blocking by an agent that went.
//!
//! Controls: answer `EndVpnBlock` without asking the helper (kernel/vpn/block.rs) → the rules are
//! still in force after it; drop `watch_what_is_left` from the agent's start → no notice comes.
#![cfg(all(feature = "vpn", unix))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service_test_common::stored_agent::stored_agent;
use citadel_internal_service_test_common::{
    open_localhost_connection, test_notice_token, TEST_NOTICE_TOKEN,
};
use citadel_internal_service_types::{
    InternalServiceRequest as Ask, InternalServiceResponse as Said, NoticeKind, VpnBlock,
};
use citadel_sdk::vpn::citadel_vpn::{
    plan, ClientChoices, Grant, IpNet, OnAgentGone, Plan, SendThrough,
};
use citadel_vpn_helper_client::HelperClient;
use std::time::{Duration, UNIX_EPOCH};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use tokio::time::timeout;
use uuid::Uuid;
use vpn_workspace_exit_support::member_machine::{helper, Helper};

const ANSWERS_WITHIN: Duration = Duration::from_secs(20);
/// Longer than the agent waits between two looks at the helper.
const LOOKS_WITHIN: Duration = Duration::from_secs(8);
/// The number of the tunnel the agent that went away had.
const TUNNEL: u64 = 1;

fn full_tunnel() -> Plan {
    let everything = IpNet::new("0.0.0.0".parse().unwrap(), 0).unwrap();
    let grant = Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: None,
        routes: vec![everything],
        resolvers: vec!["10.77.0.1".parse().unwrap()],
        mtu: citadel_sdk::vpn::citadel_vpn::VPN_MTU,
    };
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: false,
        on_agent_gone: OnAgentGone::Hold,
        accept_overlap: false,
    };
    plan(&grant, &choices, &[]).unwrap()
}

/// A helper whose agent went away under a tunnel, its block to end after `limit`.
fn blocked_for(limit: Duration) -> Helper {
    let helper = helper();
    let mut client = HelperClient::connect(&helper.socket, ANSWERS_WITHIN).unwrap();
    client.apply(TUNNEL, &full_tunnel(), vec![], limit).unwrap();
    drop(client);
    assert!(helper.machine.recorded().rules.is_some(), "it blocks");
    helper
}

/// A window of an agent with no account, over `helper`; it hears native notices too.
struct Page {
    ask: UnboundedSender<Ask>,
    said: UnboundedReceiver<Said>,
    _store: tempfile::TempDir,
}

impl Page {
    async fn open(helper: &Helper) -> Self {
        let store = tempfile::tempdir().unwrap();
        let socket = helper.socket.clone();
        let (addr, _, _) = stored_agent(store.path(), |agent| {
            agent
                .with_vpn_helper(socket)
                .with_connections_checked_for_their_user(true)
                .with_notice_token(test_notice_token())
        })
        .await
        .unwrap();
        let (ask, mut said) = open_localhost_connection(addr).await.unwrap();
        let subscribe = Ask::NoticeSubscribe {
            request_id: Uuid::new_v4(),
            token: TEST_NOTICE_TOKEN.into(),
        };
        ask.send(subscribe).unwrap();
        // Refused, it would hear no notice whatever happened.
        let heard = async {
            loop {
                match said.recv().await.expect("the page stays open") {
                    Said::NoticeRows(_) => return,
                    Said::NoticeFailure(why) => panic!("no notices: {why:?}"),
                    _ => {}
                }
            }
        };
        timeout(ANSWERS_WITHIN, heard).await.expect("subscribed");
        Self {
            ask,
            said,
            _store: store,
        }
    }

    async fn block(&mut self, ask: impl FnOnce(Uuid) -> Ask) -> VpnBlock {
        let id = Uuid::new_v4();
        self.ask.send(ask(id)).unwrap();
        let answer = async {
            loop {
                match self.said.recv().await.expect("the page stays open") {
                    Said::VpnBlock(block) => return block,
                    Said::VpnBlockFailure(why) => panic!("refused: {why:?}"),
                    _ => {}
                }
            }
        };
        let block = timeout(ANSWERS_WITHIN, answer).await.expect("answered");
        assert_eq!(block.request_id, Some(id));
        block
    }

    async fn notice(&mut self) -> citadel_internal_service_types::NativeNotice {
        loop {
            if let Said::NativeNotice(notice) = self.said.recv().await.expect("open") {
                return *notice;
            }
        }
    }
}

fn get(request_id: Uuid) -> Ask {
    Ask::GetVpnBlock { request_id }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_page_with_no_account_sees_the_block_and_ends_it() {
    citadel_logging::setup_log();
    let limit = Duration::from_secs(600);
    let helper = blocked_for(limit);
    let mut page = Page::open(&helper).await;

    let block = page.block(get).await;
    assert_eq!((block.blocked, block.workspace_answered), (true, None));
    let now = UNIX_EPOCH.elapsed().unwrap().as_millis() as u64;
    let left = block.ends_utc_ms.expect("a clock runs").saturating_sub(now);
    assert!((500_000..=600_000).contains(&left), "{left} ms left");

    let ended = page
        .block(|request_id| Ask::EndVpnBlock { request_id })
        .await;
    let open = (false, None, None);
    let of = |b: VpnBlock| (b.blocked, b.workspace_answered, b.ends_utc_ms);
    assert_eq!(of(ended), open);
    let left = helper.machine.recorded();
    assert_eq!((left.rules, left.device), (None, None), "put back");
    assert_eq!(of(page.block(get).await), open);

    // The person ended it themselves: nothing is news to them.
    let told = timeout(LOOKS_WITHIN, page.notice()).await;
    assert!(told.is_err(), "told of what they did: {told:?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_block_that_ends_by_its_clock_after_a_restart_is_told_and_names_no_account() {
    citadel_logging::setup_log();
    let helper = blocked_for(Duration::from_secs(5));
    let mut page = Page::open(&helper).await;
    let notice = timeout(ANSWERS_WITHIN, page.notice()).await.expect("told");
    assert_eq!((notice.cid, notice.kind), (0, NoticeKind::VpnTurnedOff));
    assert_eq!(notice.target.account, "");
    let told = "Blocking has ended: traffic leaves without the VPN.";
    assert!(notice.body.ends_with(told), "{notice:?}");
    assert_eq!(helper.machine.recorded().rules, None);
}
