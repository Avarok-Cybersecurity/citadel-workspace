//! A page follows its installed agent; the agent stops, starts again on its own store and is
//! given back what the browser copied: the sessions are there, and nobody was asked for a
//! password (docs/AGENT-HANDOVER.md §5). For an agent that knows whose program connects and for
//! one that does not. The agent keeps no resume credential on its disk, so the copy is the only
//! way back.

use crate::agent_process::AgentProcess;
use crate::handover::following::{export, import, leads, Browser, TTL_MS};
use crate::handover::shows::{asks, shows};
use crate::handover::Done;
use crate::restart::{listener, Host};
use crate::supervised::spawn_agent_for;
use crate::support::temp_store;
use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_types::{
    AccountRecordKey, AccountRecords, ConfigCommand, InternalServiceRequest,
    InternalServiceResponse, LeaseIntent,
};
use common::pq::{username, PASSWORD};
use common::pq_accounts::password_offer;
use common::pq_window::{Offer, Window, WAIT};
use std::collections::BTreeSet;
use std::error::Error;
use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

pub(crate) const DAY: Duration = Duration::from_secs(86_400);

pub(crate) async fn start<const OWNER_CHECKED: bool>(
    store: &Path,
) -> Result<(SocketAddr, AgentProcess), Box<dyn Error>> {
    let store = store.to_path_buf();
    AgentProcess::start(move || async move {
        spawn_agent_for::<PageTcp<OWNER_CHECKED>>(&store, Some(AGENT_SUPERVISOR)).await
    })
    .await
}

/// The browser takes copies until it has the sessions of `cids` too.
pub(crate) async fn follows(page: &mut Window, browser: &Browser, cids: &BTreeSet<u64>) -> Done {
    let taken = async {
        loop {
            let answer = asks(page, export(Some(TTL_MS))).await?;
            let InternalServiceResponse::AccountRecordsExported(copy) = answer else {
                return Err(format!("no copy: {answer:?}").into());
            };
            let records = copy.records;
            let has = sessions_in(&records);
            let _written = browser.follows(records).await?;
            if has == *cids {
                return Done::Ok(());
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    };
    tokio::time::timeout(WAIT, taken).await?
}

fn sessions_in(records: &AccountRecords) -> BTreeSet<u64> {
    let of = |key: &AccountRecordKey| match key {
        AccountRecordKey::KeptSession { cid } => Some(*cid),
        _ => None,
    };
    let kept = records.records.iter().filter(|one| one.bytes.is_some());
    kept.filter_map(|one| of(&one.key)).collect()
}

/// As the page gives them (kept-sessions-back.ts): the kept sessions and nothing else.
pub(crate) async fn gives_back(page: &mut Window, browser: &Browser) -> Done {
    let given = browser.standby.answer(export(None)).await;
    let Some(InternalServiceResponse::AccountRecordsExported(given)) = given else {
        return Err(format!("the browser gave nothing: {given:?}").into());
    };
    let mut records = given.records;
    let is_session = |key: &AccountRecordKey| matches!(key, AccountRecordKey::KeptSession { .. });
    records.records.retain(|one| is_session(&one.key));
    let take = LeaseIntent::TakeLease { ttl_ms: TTL_MS };
    let taken = asks(page, import(records, take)).await?;
    match taken {
        InternalServiceResponse::AccountRecordsImported(_) => Ok(()),
        other => Err(format!("not taken: {other:?}").into()),
    }
}

pub(crate) async fn signed_in(page: &mut Window) -> Result<BTreeSet<u64>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    match asks(page, InternalServiceRequest::GetSessions { request_id }).await? {
        InternalServiceResponse::GetSessionsResponse(listed) => {
            Ok(listed.sessions.iter().map(|one| one.cid).collect())
        }
        other => Err(format!("no list of sessions: {other:?}").into()),
    }
}

pub(crate) async fn come_back(page: &mut Window, cids: &BTreeSet<u64>) -> Done {
    let back = async {
        while signed_in(page).await? != *cids {
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        Done::Ok(())
    };
    tokio::time::timeout(WAIT, back).await??;
    for cid in cids {
        let request = InternalServiceRequest::ConnectionManagement {
            request_id: Uuid::new_v4(),
            management_command: ConfigCommand::ClaimSession {
                session_cid: *cid,
                only_if_orphaned: true,
            },
        };
        let claimed = asks(page, request).await?;
        let ok = matches!(
            claimed,
            InternalServiceResponse::ConnectionManagementSuccess(_)
        );
        assert!(ok, "{claimed:?}");
    }
    Ok(())
}

async fn comes_back<const OWNER_CHECKED: bool>(accounts: usize) -> Done {
    common::setup_log();
    let mut host = Host::new();
    host.resume = Some(DAY);
    let (_server, server) = host.start(listener()?);
    let (store, browser) = (temp_store(), Browser::new().await?);
    let (agent, process) = start::<OWNER_CHECKED>(&store).await?;
    let mut page = Window::open(agent).await?;
    let mut cids = BTreeSet::new();
    for _ in 0..accounts {
        let name = username("back");
        page.register(server, &name, PASSWORD).await??;
        let offer = Offer {
            resume_lifetime_s: Some(3_600),
            ..password_offer()
        };
        cids.insert(page.sign_in(server, &name, &offer).await??);
    }
    let _writes = asks(&mut page, leads()).await?;
    follows(&mut page, &browser, &cids).await?;
    drop(page);
    process.exit().await?;

    let (agent, _process) = start::<OWNER_CHECKED>(&store).await?;
    let mut page = Window::open(agent).await?;
    assert_eq!(signed_in(&mut page).await?, BTreeSet::new());
    assert_eq!(shows(&mut page, &browser).await?, cids);
    gives_back(&mut page, &browser).await?;
    come_back(&mut page, &cids).await?;
    // And the next copy has them, for the restart after this one.
    follows(&mut page, &browser, &cids).await
}

#[tokio::test(flavor = "multi_thread")]
async fn one_account_where_the_agent_does_not_know_who_connects() -> Done {
    comes_back::<false>(1).await
}

#[tokio::test(flavor = "multi_thread")]
async fn two_accounts_where_the_agent_does_not_know_who_connects() -> Done {
    comes_back::<false>(2).await
}

#[tokio::test(flavor = "multi_thread")]
async fn two_accounts_where_it_does() -> Done {
    comes_back::<true>(2).await
}
