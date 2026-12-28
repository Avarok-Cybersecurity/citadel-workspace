//! An account deleted in the browser while the installed agent is away: the browser's agent notes
//! it once the server has confirmed it, tells the installed one, and forgets the note when that
//! one needs it no more.

use crate::a_removed_account_leaves_nothing_to_the_next::on_disk;
use crate::handover::following::{export, import, lent, Browser, TTL_MS};
use crate::handover::shows::asks;
use crate::handover::{agent_process, copied, reached, records_of, stopped, window, Done, User};
use crate::held_account::agent;
use crate::removal::{copy_for, file_key_of, gives};
use crate::restart::{listener, stop, Host, Running};
use crate::support::{expect, register, temp_store, username};
use citadel_internal_service::kernel::handover::Standby;
use citadel_internal_service::kernel::kept_sessions::MemoryShelf;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_types::{
    AccountRecordKey, AccountRecords, InternalServiceRequest, InternalServiceResponse, LeaseIntent,
    RemovalNote,
};
use citadel_sdk::prelude::BackendType;
use std::error::Error;
use std::path::PathBuf;
use std::sync::Arc;
use uuid::Uuid;

struct Two {
    who: User,
    cid: u64,
    installed: PathBuf,
    browsers: PathBuf,
    server: Running,
}

async fn on_both() -> Result<Two, Box<dyn Error>> {
    common::setup_log();
    let (server, at) = Host::new().start(listener()?);
    let who = User {
        server: at.to_string(),
        name: username(),
    };
    let installed = temp_store();
    let (agent, node) = agent_process(&installed).await?;
    let mut page = reached(agent).await?;
    let cid = register(&mut page.0, &mut page.1, &who.server, &who.name).await??;
    stopped(window(page, cid), node).await?;
    let browsers = copied(&installed)?;
    Ok(Two {
        who,
        cid,
        installed,
        browsers,
        server,
    })
}

/// Deletes the account in the browser; whether the server said it is gone.
async fn deletes(two: Two, server_is_gone: bool) -> Result<bool, Box<dyn Error>> {
    let (mut browser, node) = two.who.on_the_browsers(&two.browsers).await?;
    if server_is_gone {
        stop(two.server).await;
    }
    let request_id = Uuid::new_v4();
    let cid = two.cid;
    let request = InternalServiceRequest::Deregister { request_id, cid };
    common::send(&mut browser.sink, request).await?;
    let gone = tokio::time::timeout(std::time::Duration::from_secs(60), async {
        loop {
            let said = expect(&mut browser.stream, |r| match r {
                InternalServiceResponse::DeregisterSuccess(_) => Some(true),
                InternalServiceResponse::DeregisterFailure(_) => Some(false),
                _ => None,
            });
            if let Ok(said) = said.await {
                return said;
            }
        }
    });
    let gone = gone.await?;
    stopped(browser, node).await?;
    Ok(gone)
}

async fn notes(standby: &Standby) -> Result<Vec<RemovalNote>, Box<dyn Error>> {
    match standby.answer(export(None)).await {
        Some(InternalServiceResponse::AccountRecordsExported(given)) => {
            Ok(given.records.removed.ok_or("no word of notes")?)
        }
        other => Err(format!("{other:?}").into()),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn it_is_told_until_the_installed_agent_is_done_with_it() -> Done {
    let two = on_both().await?;
    let (browsers, installed, cid) = (two.browsers.clone(), two.installed.clone(), two.cid);
    assert!(deletes(two, false).await?);
    let given = records_of(&browsers).await?;
    let noted: Vec<u64> = given.removed.iter().flatten().map(|one| one.cid).collect();
    assert_eq!(noted, [cid]);

    let (agent, _node) = agent_process(&installed).await?;
    let mut page = reached(agent).await?;
    let take = LeaseIntent::TakeLease { ttl_ms: TTL_MS };
    common::send(&mut page.0, import(given, take)).await?;
    expect(&mut page.1, |r| {
        matches!(r, InternalServiceResponse::AccountRecordsImported(_)).then_some(())
    })
    .await?;

    let backend = BackendType::Filesystem(browsers.to_string_lossy().into_owned());
    let standby = Standby::open(backend, Arc::new(MemoryShelf::default())).await?;
    assert_eq!(notes(&standby).await?.len(), 1, "kept until it is told");
    let browser = Browser {
        store: browsers.clone(),
        standby,
    };
    let copy = lent(&mut page).await?.records;
    let settled = copy.settled.iter().flatten().map(|one| one.cid);
    assert_eq!(settled.collect::<Vec<_>>(), [cid]);
    let _written = browser.follows(copy).await?;
    assert_eq!(notes(&browser.standby).await?, []);
    assert!(browser.has().await?.is_empty());
    Ok(())
}

/// An agent of version 0.15.39 reads no notes, and lends every account it has.
#[tokio::test(flavor = "multi_thread")]
async fn its_file_keys_are_not_taken_from_an_agent_that_still_has_it() -> Done {
    let two = on_both().await?;
    let (browsers, installed, cid) = (two.browsers.clone(), two.installed.clone(), two.cid);
    assert!(deletes(two, false).await?);
    let given = records_of(&browsers).await?.records;
    let mut lent = records_of(&copied(&installed)?).await?.records;
    lent.retain(|one| one.key != AccountRecordKey::RevfsVault);
    let mut page = Window::open(agent::<PageTcp<true>>(&installed).await?).await?;
    let taken = asks(&mut page, gives(given, None)).await?;
    assert!(matches!(
        taken,
        InternalServiceResponse::AccountRecordsImported(_)
    ));
    let copy = AccountRecords {
        lease: copy_for(&mut page).await?.lease,
        records: lent,
        removed: None,
        settled: None,
        another: None,
    };
    let key = file_key_of(&copy.records, cid)?;
    assert!(!on_disk(&browsers, &key)?);

    let backend = BackendType::Filesystem(browsers.to_string_lossy().into_owned());
    let standby = Standby::open(backend, Arc::new(MemoryShelf::default())).await?;
    let browser = Browser {
        store: browsers.clone(),
        standby,
    };
    let _written = browser.follows(copy).await?;
    assert!(browser.has().await?.is_empty());
    assert!(!on_disk(&browsers, &key)?);
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn one_the_server_did_not_confirm_is_not_noted() -> Done {
    let two = on_both().await?;
    let browsers = two.browsers.clone();
    assert!(!deletes(two, true).await?);
    assert_eq!(records_of(&browsers).await?.removed, Some(Vec::new()));
    Ok(())
}
