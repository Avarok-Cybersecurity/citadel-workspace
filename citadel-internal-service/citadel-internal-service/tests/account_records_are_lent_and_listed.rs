//! What a page is answered when it asks the installed agent for its account records, and what the
//! agent's list says of it (docs/AGENT-HANDOVER.md), over a real connection.

use crate::handover::{agent_process, reached, Done, Sink};
use crate::supervised::spawn_agent_for;
use crate::support::{expect, register, spawn_server, temp_store, username, Stream};
use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_connector::connector::wrap_tcp_conn;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::{BindableInterface, PageTcp};
use citadel_internal_service_types::{
    AccountRecordKey, HandoverRefusalDetail, InternalServicePayload, InternalServiceRequest,
    InternalServiceResponse, LeaseIntent, RecordCopy, RecordCopyOutcome,
};
use futures::StreamExt;
use std::error::Error;
use std::net::SocketAddr;
use uuid::Uuid;

type Page = (Sink, Stream);
type Answered = Result<Vec<AccountRecordKey>, Option<HandoverRefusalDetail>>;

async fn asks(
    page: &mut Page,
    renew_lease_for_ms: Option<u64>,
    with_file_keys: bool,
) -> Result<Answered, Box<dyn Error>> {
    let request = InternalServiceRequest::ExportAccountRecords {
        request_id: Uuid::new_v4(),
        renew_lease_for_ms,
        with_page_values: true,
        with_file_keys,
        only_kept_sessions: false,
    };
    common::send(&mut page.0, request).await?;
    expect(&mut page.1, |r| match r {
        InternalServiceResponse::AccountRecordsExported(done) => {
            Some(Ok(done.records.records.iter().map(|one| one.key).collect()))
        }
        InternalServiceResponse::HandoverFailure(failed) => Some(Err(failed.detail)),
        _ => None,
    })
    .await
}

async fn listed(page: &mut Page) -> Result<Vec<RecordCopy>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::ListRecordCopies { request_id };
    common::send(&mut page.0, request).await?;
    expect(&mut page.1, |r| match r {
        InternalServiceResponse::RecordCopies(list) => Some(list.copies),
        _ => None,
    })
    .await
}

/// A page from 0.15.38 asks without file keys, and gives with no lease to renew.
#[tokio::test(flavor = "multi_thread")]
async fn a_page_is_lent_the_accounts_without_the_vault_and_everything_asked_is_listed() -> Done {
    common::setup_log();
    let port = spawn_server().await?;
    let store = temp_store();
    let (agent, process) = agent_process(&store).await?;
    let mut page = reached(agent).await?;
    let (server, name) = (format!("localhost:{port}"), username());
    let cid = register(&mut page.0, &mut page.1, &server, &name).await??;
    let take = InternalServiceRequest::ImportAccountRecords {
        request_id: Uuid::new_v4(),
        records: citadel_internal_service_types::AccountRecords {
            lease: None,
            records: Vec::new(),
            removed: None,
            settled: None,
            another: None,
        },
        lease: LeaseIntent::TakeLease { ttl_ms: 15_000 },
    };
    common::send(&mut page.0, take).await?;
    expect(&mut page.1, |r| {
        matches!(r, InternalServiceResponse::AccountRecordsImported(_)).then_some(())
    })
    .await?;

    let renew = Some(15_000);
    let outdated = asks(&mut page, renew, false).await?;
    assert_eq!(outdated, Err(Some(HandoverRefusalDetail::PageOutdated)));
    let given = asks(&mut page, None, false).await?;
    assert_eq!(given, Err(Some(HandoverRefusalDetail::LendsOnly)));
    for _twice in 0..2 {
        let lent = asks(&mut page, renew, true)
            .await?
            .map_err(|why| format!("{why:?}"))?;
        assert!(
            lent.contains(&AccountRecordKey::Account { cid }),
            "{lent:?}"
        );
        assert!(lent.contains(&AccountRecordKey::FileKeys), "{lent:?}");
        assert!(!lent.contains(&AccountRecordKey::RevfsVault), "{lent:?}");
    }

    let list = listed(&mut page).await?;
    assert_eq!(list.len(), 3, "{list:?}");
    assert_eq!(list[0].outcome, RecordCopyOutcome::Lent, "latest first");
    let origin = Some("https://workspace.test");
    assert!(
        list.iter().all(|row| row.origin.as_deref() == origin),
        "{list:?}"
    );
    drop(page);
    process.exit().await?;

    let (agent, _process) = agent_process(&store).await?;
    let mut page = reached(agent).await?;
    let rows = |list: &[RecordCopy]| {
        let rows = list.iter().map(|row| (row.first_ms, row.outcome));
        rows.collect::<Vec<_>>()
    };
    let after = listed(&mut page).await?;
    assert_eq!(rows(&after), rows(&list), "it outlives the agent's process");
    Ok(())
}

/// What the agent greets a connection with: whether it checks whose connections it takes.
async fn greets_as_checking(agent: SocketAddr) -> Result<bool, Box<dyn Error>> {
    let mut conn = wrap_tcp_conn(tokio::net::TcpStream::connect(agent).await?);
    match conn.next().await.ok_or("no greeting")?? {
        InternalServicePayload::Response(InternalServiceResponse::ServiceConnectionAccepted(
            greeting,
        )) => Ok(greeting.connection_owner_checked),
        other => Err(format!("not a greeting: {other:?}").into()),
    }
}

/// An agent whose callers are pages, on a store of its own: what it greets with, and what it
/// answers a page that asks for a copy.
async fn greeting_and_answer<I: BindableInterface>() -> Result<(bool, Answered), Box<dyn Error>> {
    let (agent, _node) = spawn_agent_for::<I>(&temp_store(), Some(AGENT_SUPERVISOR)).await?;
    let mut page = reached(agent).await?;
    let answer = asks(&mut page, Some(15_000), true).await?;
    Ok((greets_as_checking(agent).await?, answer))
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_answers_everywhere_and_says_it_checks_only_where_it_checks_its_connections(
) -> Done {
    common::setup_log();
    let (says_it_checks, lent) = greeting_and_answer::<PageTcp<true>>().await?;
    assert!(says_it_checks);
    assert!(lent.is_ok(), "{lent:?}");
    let (says_it_checks, lent) = greeting_and_answer::<PageTcp<false>>().await?;
    assert!(!says_it_checks);
    assert!(lent.is_ok(), "{lent:?}");
    Ok(())
}
