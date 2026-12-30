//! An agent that does not know whose program connects lends each page the accounts it has shown,
//! over real connections (docs/AGENT-HANDOVER.md §5).

use crate::handover::following::{lent, Page};
use crate::handover::{reached, Done};
use crate::held_account;
use crate::identity::{create_identity, UNLOCK};
use crate::support::{expect, register, spawn_server, temp_store, username, PASSWORD};
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_types::{
    AccountRecordKey, FailureReason, IdentityOutcome, InternalServiceRequest,
    InternalServiceResponse,
};
use std::collections::BTreeSet;
use std::error::Error;
use uuid::Uuid;
use AccountRecordKey::{Account, Identity, KeptSession, MailboxKey, PageValues, RevfsVault};

type Outcome = Result<IdentityOutcome, Box<dyn Error>>;

/// The records `page` is lent that are one account's or of every account at once.
async fn given(page: &mut Page) -> Result<BTreeSet<AccountRecordKey>, Box<dyn Error>> {
    let records = lent(page).await?.records.records;
    let named = |key: &AccountRecordKey| {
        matches!(
            key,
            Account { .. }
                | MailboxKey { .. }
                | KeptSession { .. }
                | Identity
                | PageValues
                | RevfsVault
        )
    };
    let with_bytes = records.iter().filter(|one| one.bytes.is_some());
    Ok(with_bytes.map(|one| one.key).filter(named).collect())
}

fn accounts(given: &BTreeSet<AccountRecordKey>) -> Vec<u64> {
    let of = |key: &AccountRecordKey| match key {
        Account { cid } => Some(*cid),
        _ => None,
    };
    given.iter().filter_map(of).collect()
}

fn of_all(given: &BTreeSet<AccountRecordKey>) -> bool {
    [Identity, PageValues, RevfsVault]
        .iter()
        .any(|key| given.contains(key))
}

/// A window's value in the agent's own record, which `PageValues` carries.
async fn keeps_a_value(page: &mut Page) -> Done {
    let request = InternalServiceRequest::LocalDBSetKV {
        request_id: Uuid::new_v4(),
        cid: 0,
        peer_cid: None,
        key: "known_servers".to_string(),
        value: b"[]".to_vec(),
    };
    common::send(&mut page.0, request).await?;
    expect(&mut page.1, |r| {
        matches!(r, InternalServiceResponse::LocalDBSetKVSuccess(_)).then_some(())
    })
    .await
}

/// Nothing in what `page` is answered names one of `others`.
async fn says_nothing_of(page: &mut Page, others: &[(u64, &str)]) -> Done {
    let answer = lent(page).await?;
    assert_eq!(answer.not_proved, Some(Vec::new()));
    assert_eq!(answer.left_out, Some(Vec::new()));
    for (cid, name) in others {
        let number = cid.to_le_bytes();
        let decimal = cid.to_string();
        let needles = [name.as_bytes(), decimal.as_bytes(), &number[..]];
        for record in &answer.records.records {
            assert!(!format!("{:?}", record.key).contains(&decimal), "{name}");
            let bytes = record.bytes.as_deref().unwrap_or_default();
            for needle in needles {
                let named = bytes.windows(needle.len()).any(|part| part == needle);
                assert!(!named, "{:?} names {name}", record.key);
            }
        }
    }
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn of_three_accounts_each_page_is_lent_its_own_and_told_of_no_other() -> Done {
    common::setup_log();
    let server = format!("localhost:{}", spawn_server().await?);
    let agent = held_account::agent::<PageTcp<false>>(&temp_store()).await?;
    let mut nobodys = reached(agent).await?;
    let mut pages = Vec::new();
    for _ in 0..3 {
        let (mut page, name) = (reached(agent).await?, username());
        let cid = register(&mut page.0, &mut page.1, &server, &name).await??;
        pages.push((page, cid, name));
    }
    keeps_a_value(&mut pages[0].0).await?;

    let all: Vec<(u64, String)> = pages.iter().map(|(_, c, n)| (*c, n.clone())).collect();
    for (page, own, _) in &mut pages {
        let given = given(page).await?;
        assert_eq!(accounts(&given), [*own]);
        assert!(!of_all(&given), "{given:?}");
        let others: Vec<(u64, &str)> = all
            .iter()
            .filter(|(cid, _)| cid != own)
            .map(|(cid, name)| (*cid, name.as_str()))
            .collect();
        says_nothing_of(page, &others).await?;
    }
    assert_eq!(given(&mut nobodys).await?, BTreeSet::new());
    let all: Vec<(u64, &str)> = all.iter().map(|(c, n)| (*c, n.as_str())).collect();
    says_nothing_of(&mut nobodys, &all).await
}

#[tokio::test(flavor = "multi_thread")]
async fn the_identity_goes_to_the_page_that_opened_it() -> Done {
    common::setup_log();
    let agent = held_account::agent::<PageTcp<false>>(&temp_store()).await?;
    let (mut owners, mut nobodys) = (reached(agent).await?, reached(agent).await?);
    let _fingerprint = create_identity(&mut owners.0, &mut owners.1).await?;
    keeps_a_value(&mut owners).await?;
    assert_eq!(given(&mut nobodys).await?, BTreeSet::new());
    assert_eq!(given(&mut owners).await?, BTreeSet::from([Identity]));
    Ok(())
}

async fn outcome(page: &mut Page, request: InternalServiceRequest) -> Outcome {
    let id = *request.request_id().ok_or("a request with no id")?;
    common::send(&mut page.0, request).await?;
    expect(&mut page.1, |r| match r {
        InternalServiceResponse::IdentitySuccess(s) if s.request_id == Some(id) => {
            Some(Ok(s.outcome))
        }
        InternalServiceResponse::IdentityFailure(f) if f.request_id == Some(id) => {
            Some(Err(f.message))
        }
        _ => None,
    })
    .await?
    .map_err(Into::into)
}

/// Each page opens it with the passphrase; one that only exports or locks it does not.
#[tokio::test(flavor = "multi_thread")]
async fn the_identity_goes_to_a_page_that_unlocks_or_imports_it() -> Done {
    common::setup_log();
    let agent = held_account::agent::<PageTcp<false>>(&temp_store()).await?;
    let mut first = reached(agent).await?;
    let _fingerprint = create_identity(&mut first.0, &mut first.1).await?;
    let password = || UNLOCK.as_bytes().to_vec().into();
    let mut page = reached(agent).await?;
    let request_id = Uuid::new_v4();
    let exports = InternalServiceRequest::IdentityExport {
        request_id,
        unlock_password: password(),
    };
    let IdentityOutcome::Exported { phrase } = outcome(&mut page, exports).await? else {
        return Err("no phrase".into());
    };
    assert_eq!(given(&mut page).await?, BTreeSet::new());
    let unlock = InternalServiceRequest::IdentityUnlock {
        request_id,
        unlock_password: password(),
        for_account: None,
    };
    let _unlocked = outcome(&mut page, unlock).await?;
    assert_eq!(given(&mut page).await?, BTreeSet::from([Identity]));
    let _locked = outcome(
        &mut first,
        InternalServiceRequest::IdentityLock { request_id },
    )
    .await?;
    assert_eq!(given(&mut page).await?, BTreeSet::new());

    let fresh = held_account::agent::<PageTcp<false>>(&temp_store()).await?;
    let (mut page, mut nobodys) = (reached(fresh).await?, reached(fresh).await?);
    let import = InternalServiceRequest::IdentityImport {
        request_id,
        phrase: phrase.join(" ").as_str().into(),
        unlock_password: password(),
    };
    let _imported = outcome(&mut page, import).await?;
    assert_eq!(given(&mut page).await?, BTreeSet::from([Identity]));
    assert_eq!(given(&mut nobodys).await?, BTreeSet::new());
    Ok(())
}

/// The number of an account is made of its username, so the same name at another server is the
/// same number: a page that runs a server cannot show someone's account through it.
#[tokio::test(flavor = "multi_thread")]
async fn a_name_at_another_server_does_not_show_the_account_of_that_name() -> Done {
    common::setup_log();
    let server = format!("localhost:{}", spawn_server().await?);
    let own_server = format!("localhost:{}", spawn_server().await?);
    let agent = held_account::agent::<PageTcp<false>>(&temp_store()).await?;
    let (mut alices, mut others) = (reached(agent).await?, reached(agent).await?);
    let name = username();
    let alice = register(&mut alices.0, &mut alices.1, &server, &name).await??;

    let registered = register(&mut others.0, &mut others.1, &own_server, &name).await?;
    assert!(registered.is_err(), "{registered:?}");
    let connect = InternalServiceRequest::Connect {
        resume_lifetime_s: None,
        request_id: Uuid::new_v4(),
        username: name,
        server_address: own_server,
        password: Some(PASSWORD.as_bytes().to_vec().into()),
        security_key: false,
        recovery_phrase: None,
        connect_mode: citadel_sdk::prelude::ConnectMode::Standard { force_login: false },
        udp_mode: Default::default(),
        keep_alive_timeout: None,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        server_password: None,
        admission_token: None,
    };
    common::send(&mut others.0, connect).await?;
    let refused = expect(&mut others.1, |r| match r {
        InternalServiceResponse::ConnectFailure(f) => Some(Ok(f.reason_code)),
        InternalServiceResponse::ConnectSuccess(s) => Some(Err(s.cid)),
        _ => None,
    })
    .await?;
    assert_eq!(refused, Ok(Some(FailureReason::AccountOnAnotherServer)));

    assert_eq!(given(&mut others).await?, BTreeSet::new());
    assert_eq!(accounts(&given(&mut alices).await?), [alice]);
    Ok(())
}
