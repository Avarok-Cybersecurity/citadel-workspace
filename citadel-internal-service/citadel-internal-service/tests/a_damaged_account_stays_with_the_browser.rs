//! An account's file is damaged while the installed agent is stopped. The agent starts without that
//! account, and the browser that follows it keeps its own copy, from which the account signs in.
//! An account the person removed goes from the browser too.

use crate::handover::following::{import, lent, Browser, Page, TTL_MS};
use crate::handover::{agent_process, reached, stopped, window, Done, User};
use crate::support::{
    account, expect, register, sign_in_after_restart, spawn_server, temp_store, username,
};
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    AccountRecordKey, AccountRecords, InternalServiceRequest, InternalServiceResponse, LeaseIntent,
};
use std::collections::BTreeSet;
use std::error::Error;
use std::path::{Path, PathBuf};
use uuid::Uuid;

fn is_removed(copy: &AccountRecords, cid: u64) -> bool {
    let key = AccountRecordKey::Account { cid };
    copy.records
        .iter()
        .any(|record| record.key == key && record.bytes.is_none())
}

/// Overwrites the files `store` keeps account `cid` in.
pub fn damaged(store: &Path, cid: u64) -> Done {
    fn files(dir: &Path, stem: &str, found: &mut Vec<PathBuf>) -> std::io::Result<()> {
        for entry in std::fs::read_dir(dir)? {
            let path = entry?.path();
            if path.is_dir() {
                files(&path, stem, found)?;
            } else if path.file_stem().is_some_and(|name| name == stem) {
                found.push(path);
            }
        }
        Ok(())
    }
    let mut found = Vec::new();
    files(store, &cid.to_string(), &mut found)?;
    assert!(!found.is_empty(), "no file of account {cid}");
    for path in found {
        let len = std::fs::metadata(&path)?.len() as usize;
        std::fs::write(&path, vec![0xA5; len])?;
    }
    Ok(())
}

async fn loaded(page: &mut Page) -> Result<BTreeSet<u64>, Box<dyn Error>> {
    let accounts = account(&mut page.0, &mut page.1, None).await?;
    Ok(accounts.into_iter().map(|(cid, _)| cid).collect())
}

/// Two accounts of one installed agent, and a browser with a copy of both.
struct Copied {
    installed: PathBuf,
    browser: Browser,
    users: [User; 2],
    cids: [u64; 2],
}

/// The page, still open, and the agent it reaches are the last two.
async fn copied() -> Result<(Copied, Page, crate::agent_process::AgentProcess), Box<dyn Error>> {
    common::setup_log();
    let server = format!("localhost:{}", spawn_server().await?);
    let installed = temp_store();
    let (agent, process) = agent_process(&installed).await?;
    let mut page = reached(agent).await?;
    let users = [(); 2].map(|()| User {
        server: server.clone(),
        name: username(),
    });
    let mut cids = [0; 2];
    for (user, cid) in users.iter().zip(&mut cids) {
        *cid = register(&mut page.0, &mut page.1, &server, &user.name).await??;
    }
    let nothing = AccountRecords {
        lease: None,
        records: Vec::new(),
        removed: None,
        settled: None,
        another: None,
    };
    let take = import(nothing, LeaseIntent::TakeLease { ttl_ms: TTL_MS });
    common::send(&mut page.0, take).await?;
    expect(&mut page.1, |r| {
        matches!(r, InternalServiceResponse::AccountRecordsImported(_)).then_some(())
    })
    .await?;
    let browser = Browser::new().await?;
    let copy = lent(&mut page).await?;
    let _written = browser.follows(copy.records).await?;
    assert_eq!(browser.has().await?, BTreeSet::from(cids));
    let copied = Copied {
        installed,
        browser,
        users,
        cids,
    };
    Ok((copied, page, process))
}

/// `user` signs in as `cid` on the agent of the browser's store.
async fn opens(user: &User, store: &Path, cid: u64) -> Done {
    let (window, process) = user.on_the_browsers(store).await?;
    assert_eq!(window.cid, cid);
    stopped(window, process).await
}

#[tokio::test(flavor = "multi_thread")]
async fn the_browser_keeps_a_damaged_account_and_follows_the_other() -> Done {
    let (met, page, process) = copied().await?;
    let [good, broken] = met.cids;
    stopped(window(page, good), process).await?;
    damaged(&met.installed, broken)?;

    let (agent, process) = agent_process(&met.installed).await?;
    let mut page = reached(agent).await?;
    let [user, _] = &met.users;
    let _cid = sign_in_after_restart(&mut page.0, &mut page.1, &user.server, &user.name).await?;
    assert_eq!(loaded(&mut page).await?, BTreeSet::from([good]));
    let copy = lent(&mut page).await?;
    let removed = is_removed(&copy.records, broken);
    let written = met.browser.follows(copy.records).await?;
    assert_eq!(met.browser.has().await?, BTreeSet::from(met.cids));
    assert!(!removed, "it is named as removed");
    assert_eq!(copy.left_out, Some(vec![broken]));
    let updated = AccountRecordKey::Account { cid: good };
    assert!(written.contains(&updated), "{written:?}");
    stopped(window(page, good), process).await?;

    let Browser { store, standby } = met.browser;
    drop(standby);
    for (user, cid) in met.users.iter().zip(met.cids) {
        opens(user, &store, cid).await?;
    }
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn the_browser_keeps_every_account_when_all_are_damaged() -> Done {
    let (met, page, process) = copied().await?;
    stopped(window(page, met.cids[0]), process).await?;
    for cid in met.cids {
        damaged(&met.installed, cid)?;
    }

    let (agent, process) = agent_process(&met.installed).await?;
    let mut page = reached(agent).await?;
    assert_eq!(loaded(&mut page).await?, BTreeSet::new());
    let copy = lent(&mut page).await?;
    let removed = met.cids.map(|cid| is_removed(&copy.records, cid));
    let _written = met.browser.follows(copy.records).await?;
    assert_eq!(met.browser.has().await?, BTreeSet::from(met.cids));
    assert_eq!(removed, [false; 2], "they are named as removed");
    let left_out: BTreeSet<u64> = copy.left_out.into_iter().flatten().collect();
    assert_eq!(left_out, BTreeSet::from(met.cids));
    stopped(window(page, met.cids[0]), process).await?;

    let Browser { store, standby } = met.browser;
    drop(standby);
    for (user, cid) in met.users.iter().zip(met.cids) {
        opens(user, &store, cid).await?;
    }
    Ok(())
}

/// The account is removed on the agent, which is started again before the browser's next copy.
#[tokio::test(flavor = "multi_thread")]
async fn a_removed_account_goes_from_the_browser() -> Done {
    let (met, mut page, process) = copied().await?;
    let [kept, removed] = met.cids;
    let request_id = Uuid::new_v4();
    let sign_out = InternalServiceRequest::Disconnect {
        request_id,
        cid: removed,
    };
    common::send(&mut page.0, sign_out).await?;
    expect(&mut page.1, |r| {
        common::group_rejoin::signed_out(&r, removed, request_id).then_some(())
    })
    .await?;
    let remove = InternalServiceRequest::RemoveLocalAccount {
        request_id: Uuid::new_v4(),
        cid: removed,
    };
    common::send(&mut page.0, remove).await?;
    expect(&mut page.1, |r| match r {
        InternalServiceResponse::RemoveLocalAccountSuccess(_) => Some(Ok(())),
        InternalServiceResponse::RemoveLocalAccountFailure(failed) => Some(Err(failed.message)),
        _ => None,
    })
    .await??;
    stopped(window(page, kept), process).await?;

    let (agent, process) = agent_process(&met.installed).await?;
    let mut page = reached(agent).await?;
    let [user, _] = &met.users;
    let _cid = sign_in_after_restart(&mut page.0, &mut page.1, &user.server, &user.name).await?;
    let copy = lent(&mut page).await?;
    assert!(is_removed(&copy.records, removed));
    let _written = met.browser.follows(copy.records).await?;
    assert_eq!(met.browser.has().await?, BTreeSet::from([kept]));
    stopped(window(page, kept), process).await
}
