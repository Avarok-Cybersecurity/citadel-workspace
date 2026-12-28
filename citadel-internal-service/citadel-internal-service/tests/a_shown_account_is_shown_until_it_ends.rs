//! What a page has shown counts on its connection alone, and until the account is signed out or
//! removed, on an agent that does not know whose program connects (docs/AGENT-HANDOVER.md §5).

use crate::handover::following::{lent, Page};
use crate::handover::{reached, Done};
use crate::supervised::spawn_agent_for;
use crate::support::{expect, register, sign_in_after_restart, spawn_server, temp_store, username};
use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_types::{
    AccountRecordKey, InternalServiceRequest, InternalServiceResponse,
};
use std::error::Error;
use uuid::Uuid;

/// The accounts whose records `page` is lent.
async fn lent_accounts(page: &mut Page) -> Result<Vec<u64>, Box<dyn Error>> {
    let records = lent(page).await?.records.records;
    let of = |key: &AccountRecordKey| match key {
        AccountRecordKey::Account { cid }
        | AccountRecordKey::MailboxKey { cid }
        | AccountRecordKey::KeptSession { cid } => Some(*cid),
        _ => None,
    };
    let kept = records.iter().filter(|one| one.bytes.is_some());
    let mut cids: Vec<u64> = kept.filter_map(|one| of(&one.key)).collect();
    cids.dedup();
    Ok(cids)
}

struct Met {
    server: String,
    name: String,
    cid: u64,
    first: Page,
    second: Page,
}

/// The first of two pages registers an account, and is lent it.
async fn met() -> Result<(Met, tokio::task::JoinHandle<()>), Box<dyn Error>> {
    common::setup_log();
    let server = format!("localhost:{}", spawn_server().await?);
    let (agent, node) =
        spawn_agent_for::<PageTcp<false>>(&temp_store(), Some(AGENT_SUPERVISOR)).await?;
    let (mut first, second) = (reached(agent).await?, reached(agent).await?);
    let name = username();
    let cid = register(&mut first.0, &mut first.1, &server, &name).await??;
    assert_eq!(lent_accounts(&mut first).await?, [cid]);
    let met = Met {
        server,
        name,
        cid,
        first,
        second,
    };
    Ok((met, node))
}

#[tokio::test(flavor = "multi_thread")]
async fn it_counts_for_no_other_connection_and_ends_with_its_own() -> Done {
    let (mut met, _node) = met().await?;
    assert_eq!(lent_accounts(&mut met.second).await?, [] as [u64; 0]);
    drop(met.first);
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    let claim = InternalServiceRequest::ConnectionManagement {
        request_id: Uuid::new_v4(),
        management_command: citadel_internal_service_types::ConfigCommand::ClaimSession {
            session_cid: met.cid,
            only_if_orphaned: false,
        },
    };
    common::send(&mut met.second.0, claim).await?;
    expect(&mut met.second.1, |r| {
        matches!(r, InternalServiceResponse::ConnectionManagementSuccess(_)).then_some(())
    })
    .await?;
    assert_eq!(lent_accounts(&mut met.second).await?, [] as [u64; 0]);
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn it_ends_when_the_account_is_signed_out() -> Done {
    let (mut met, _node) = met().await?;
    let (request_id, cid) = (Uuid::new_v4(), met.cid);
    let sign_out = InternalServiceRequest::Disconnect { request_id, cid };
    common::send(&mut met.first.0, sign_out).await?;
    expect(&mut met.first.1, |r| {
        common::group_rejoin::signed_out(&r, cid, request_id).then_some(())
    })
    .await?;
    assert_eq!(lent_accounts(&mut met.first).await?, [] as [u64; 0]);

    let second = &mut met.second;
    let again = sign_in_after_restart(&mut second.0, &mut second.1, &met.server, &met.name).await?;
    assert_eq!(again, cid);
    assert_eq!(lent_accounts(second).await?, [cid]);
    assert_eq!(lent_accounts(&mut met.first).await?, [] as [u64; 0]);
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn it_ends_when_the_account_is_removed() -> Done {
    let (mut met, _node) = met().await?;
    let (request_id, cid) = (Uuid::new_v4(), met.cid);
    let remove = InternalServiceRequest::Deregister { request_id, cid };
    common::send(&mut met.first.0, remove).await?;
    let removed = expect(&mut met.first.1, |r| match r {
        InternalServiceResponse::DeregisterSuccess(_) => Some(Ok(())),
        InternalServiceResponse::DeregisterFailure(failed) => Some(Err(failed.message)),
        _ => None,
    });
    removed.await??;

    let second = &mut met.second;
    let again = register(&mut second.0, &mut second.1, &met.server, &met.name).await??;
    assert_eq!(again, cid, "the same name is the same account number");
    assert_eq!(lent_accounts(second).await?, [cid]);
    assert_eq!(lent_accounts(&mut met.first).await?, [] as [u64; 0]);
    Ok(())
}
