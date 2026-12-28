//! A browser that never ran an agent of its own has no copy of the accounts, and the installed agent
//! keeps no resume credential on its disk. The page keeps the sessions it signed in itself, and
//! gives them back after a restart: nobody is asked for a password (docs/AGENT-HANDOVER.md §5).

use crate::a_restarted_agent_is_given_its_sessions_back::{come_back, signed_in, start};
use crate::an_old_page_gives_a_session_back_twice::offer;
use crate::handover::following::{import, TTL_MS};
use crate::handover::shows::asks;
use crate::handover::Done;
use crate::restart::{listener, Host};
use crate::support::temp_store;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    AccountRecordKey, AccountRecords, HandoverFailure, InternalServiceRequest,
    InternalServiceResponse, LeaseIntent, WriterLease,
};
use common::pq::{username, PASSWORD};
use common::pq_window::Window;
use std::collections::BTreeSet;
use std::error::Error;
use std::net::SocketAddr;
use std::time::Duration;
use uuid::Uuid;

/// Longer than a session that is taken needs to sign in, on this server.
const QUIET: Duration = Duration::from_secs(6);

/// As the page asks for them (kept-sessions-sealed.ts).
async fn sessions(page: &mut Window) -> Result<AccountRecords, Box<dyn Error>> {
    let asked = InternalServiceRequest::ExportAccountRecords {
        request_id: Uuid::new_v4(),
        renew_lease_for_ms: None,
        with_page_values: false,
        with_file_keys: false,
        only_kept_sessions: true,
    };
    match asks(page, asked).await? {
        InternalServiceResponse::AccountRecordsExported(given) => Ok(given.records),
        InternalServiceResponse::HandoverFailure(HandoverFailure { message, .. }) => {
            Err(message.into())
        }
        other => Err(format!("no sessions: {other:?}").into()),
    }
}

fn keys(records: &AccountRecords) -> Vec<AccountRecordKey> {
    records.records.iter().map(|one| one.key).collect()
}

async fn gives(page: &mut Window, mut records: AccountRecords) -> Done {
    records.lease = None;
    let take = LeaseIntent::TakeLease { ttl_ms: TTL_MS };
    match asks(page, import(records, take)).await? {
        InternalServiceResponse::AccountRecordsImported(_) => Ok(()),
        other => Err(format!("not taken: {other:?}").into()),
    }
}

async fn lease(page: &mut Window) -> Result<Option<WriterLease>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    match asks(page, InternalServiceRequest::GetWriterLease { request_id }).await? {
        InternalServiceResponse::WriterLeaseState(state) => Ok(state.lease),
        other => Err(format!("no lease state: {other:?}").into()),
    }
}

async fn account(page: &mut Window, server: SocketAddr) -> Result<u64, Box<dyn Error>> {
    let name = username("sealed");
    page.register(server, &name, PASSWORD).await??;
    page.sign_in(server, &name, &offer())
        .await?
        .map_err(Into::into)
}

async fn comes_back<const OWNER_CHECKED: bool>() -> Done {
    common::setup_log();
    let mut host = Host::new();
    host.resume = Some(crate::a_restarted_agent_is_given_its_sessions_back::DAY);
    let (_server, server) = host.start(listener()?);
    let store = temp_store();
    let (agent, process) = start::<OWNER_CHECKED>(&store).await?;
    let (mut page, mut other) = (Window::open(agent).await?, Window::open(agent).await?);
    let cid = account(&mut page, server).await?;
    let others = account(&mut other, server).await?;

    let kept = sessions(&mut page).await?;
    assert_eq!(keys(&kept), [AccountRecordKey::KeptSession { cid }]);
    assert_eq!(lease(&mut page).await?, None, "nothing was handed over");
    let mut stranger = Window::open(agent).await?;
    assert_eq!(keys(&sessions(&mut stranger).await?), []);
    drop((page, stranger));
    // One that ends before the restart does not come back.
    let ended = sessions(&mut other).await?;
    let request_id = Uuid::new_v4();
    let sign_out = InternalServiceRequest::Disconnect {
        request_id,
        cid: others,
    };
    let answer = asks(&mut other, sign_out).await?;
    let InternalServiceResponse::DisconnectNotification(gone) = answer else {
        return Err(format!("not signed out: {answer:?}").into());
    };
    assert_eq!((gone.cid, gone.peer_cid), (others, None));
    assert_eq!(gone.request_id, Some(request_id));
    drop(other);
    process.exit().await?;

    let (agent, _process) = start::<OWNER_CHECKED>(&store).await?;
    let mut page = Window::open(agent).await?;
    assert_eq!(signed_in(&mut page).await?, BTreeSet::new());
    gives(&mut page, ended).await?;
    gives(&mut page, kept).await?;
    come_back(&mut page, &BTreeSet::from([cid])).await?;
    tokio::time::sleep(QUIET).await;
    assert_eq!(signed_in(&mut page).await?, BTreeSet::from([cid]));
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn it_comes_back_where_the_agent_does_not_know_who_connects() -> Done {
    comes_back::<false>().await
}

#[tokio::test(flavor = "multi_thread")]
async fn it_comes_back_where_it_does() -> Done {
    comes_back::<true>().await
}
