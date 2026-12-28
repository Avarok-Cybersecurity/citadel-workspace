//! Every way a connection shows an account, on an agent that does not know whose program connects:
//! none is open to a caller who has only the account's name, its number and a server of its own at
//! the account's address.

use crate::handover::following::{export, import, TTL_MS};
use crate::handover::shows::asks;
use crate::handover::Done;
use crate::held_account::{agent, held, lent_to, Held, OTHER_PASSWORD};
use crate::restart::{listener, stop, Host};
use crate::support::temp_store;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_types::{
    AccountCopySignature, AccountProof, AccountProofAnswer, AccountProofStep, AccountRecord,
    AccountRecordKey, AccountRecords, AttachProof, ConfigCommand, InternalServiceRequest,
    InternalServiceResponse, LeaseIntent, RecordGeneration,
};
use common::pq::{username, PASSWORD};
use common::pq_accounts::password_offer;
use common::pq_window::{FakeKey, Offer, Window};
use std::collections::BTreeSet;
use std::net::TcpListener;
use uuid::Uuid;

fn with(password: &str) -> Offer {
    Offer {
        password: Some(password.into()),
        ..password_offer()
    }
}

async fn lent_nothing(page: &mut Window) -> Done {
    assert_eq!(lent_to(page).await?, BTreeSet::new());
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sign_in_the_accounts_own_server_did_not_take_shows_nothing() -> Done {
    let held = held().await?;
    let mut page = Window::open(held.agent).await?;
    for password in [OTHER_PASSWORD, PASSWORD] {
        let refused = page.sign_in(held.at, &held.name, &with(password)).await?;
        assert!(refused.is_err(), "{refused:?}");
        lent_nothing(&mut page).await?;
    }
    let with_a_key = Offer {
        key: Some(FakeKey::new(3)),
        ..with(OTHER_PASSWORD)
    };
    let refused = page.sign_in(held.at, &held.name, &with_a_key).await?;
    assert!(refused.is_err(), "{refused:?}");
    lent_nothing(&mut page).await
}

#[tokio::test(flavor = "multi_thread")]
async fn a_recovery_the_accounts_own_server_did_not_take_shows_nothing() -> Done {
    let mut held = held().await?;
    // The phrase the other server gave out for its own account of that name.
    let name = username("another");
    let theirs = held
        .others
        .register(held.at, &name, OTHER_PASSWORD)
        .await??;
    let Held {
        agent, at, name, ..
    } = held;
    let mut page = Window::open(agent).await?;
    for name in [name.clone(), format!(" {name}")] {
        let answer = page
            .recover(at, &name, &theirs.typed_phrase(), "Tablet")
            .await?;
        assert_eq!(answer.recovered_cid, None);
        assert!(answer.sign_in.is_err(), "{answer:?}");
        lent_nothing(&mut page).await?;
    }
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn joining_a_session_with_what_its_own_server_did_not_take_shows_nothing() -> Done {
    common::setup_log();
    let (own, at) = Host::new().start(listener()?);
    let agent = agent::<PageTcp<false>>(&temp_store()).await?;
    let mut owner = Window::open(agent).await?;
    let name = username("open");
    owner.register(at, &name, PASSWORD).await??;
    let cid = owner.sign_in(at, &name, &password_offer()).await??;
    stop(own).await;
    let (_server, _) = Host::new().start(TcpListener::bind(at)?);

    let mut page = Window::open(agent).await?;
    // The session is open here, so this sign-in is compared with it.
    let refused = page.sign_in(at, &name, &with(OTHER_PASSWORD)).await?;
    assert!(refused.is_err_and(|why| !why.contains("SessionAlreadyActive")));
    lent_nothing(&mut page).await?;
    let proofs = [
        AttachProof::Password(OTHER_PASSWORD.into()),
        AttachProof::Password("".into()),
        AttachProof::Token("a-token-nobody-was-given".into()),
    ];
    for proof in proofs {
        let attach = InternalServiceRequest::ConnectionManagement {
            request_id: Uuid::new_v4(),
            management_command: ConfigCommand::AttachSession {
                session_cid: cid,
                proof,
                security_key: false,
            },
        };
        let answer = asks(&mut page, attach).await?;
        let joined = matches!(answer, InternalServiceResponse::SessionAttached(_));
        assert!(!joined, "{answer:?}");
        lent_nothing(&mut page).await?;
    }
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_signature_with_another_key_shows_nothing() -> Done {
    let held = held().await?;
    let mut page = Window::open(held.agent).await?;
    let proof = |step| InternalServiceRequest::AccountProof {
        request_id: Uuid::new_v4(),
        step,
    };
    let asked = asks(&mut page, proof(AccountProofStep::Ask)).await?;
    let InternalServiceResponse::AccountProof(AccountProof {
        answer: AccountProofAnswer::Challenge(_),
        ..
    }) = asked
    else {
        return Err(format!("no number: {asked:?}").into());
    };
    let shown = vec![AccountCopySignature {
        cid: held.cid,
        signature: vec![7; 3_309],
    }];
    let answer = asks(&mut page, proof(AccountProofStep::Show(shown))).await?;
    let InternalServiceResponse::AccountProof(AccountProof {
        answer: AccountProofAnswer::Proved { cids },
        ..
    }) = answer
    else {
        return Err(format!("no answer: {answer:?}").into());
    };
    assert_eq!(cids, [] as [u64; 0]);
    lent_nothing(&mut page).await
}

/// A record another browser made of its own account, given under the number of the one held here,
/// and under a number nobody has.
#[tokio::test(flavor = "multi_thread")]
async fn records_given_under_an_accounts_number_show_nothing() -> Done {
    let held = held().await?;
    let mut others = held.others;
    others
        .sign_in(held.at, &held.name, &with(OTHER_PASSWORD))
        .await??;
    let theirs = asks(&mut others, export(Some(TTL_MS))).await?;
    let InternalServiceResponse::AccountRecordsExported(theirs) = theirs else {
        return Err(format!("no copy: {theirs:?}").into());
    };
    let is_the_account =
        |one: &&AccountRecord| one.key == AccountRecordKey::Account { cid: held.cid };
    let mut records = theirs.records.records.iter();
    let account = records.find(is_the_account).ok_or("no account in it")?;
    let made_up = held.cid.wrapping_add(1);
    let mut page = Window::open(held.agent).await?;
    for cid in [held.cid, made_up] {
        let given = AccountRecords {
            records: vec![AccountRecord {
                key: AccountRecordKey::Account { cid },
                generation: RecordGeneration {
                    lease: u64::from(u32::MAX),
                    ..account.generation
                },
                ..account.clone()
            }],
            ..theirs.records.clone()
        };
        let take = LeaseIntent::TakeLease { ttl_ms: TTL_MS };
        let answer = asks(&mut page, import(given, take)).await?;
        println!("ANSWER records under {cid}: {answer:?}");
        assert!(!lent_to(&mut page).await?.contains(&held.cid));
    }
    Ok(())
}

/// The way back to the name: the account is removed with its server gone, and then begins anew
/// with nothing of the one that was.
#[tokio::test(flavor = "multi_thread")]
async fn an_account_is_removed_with_its_server_gone_and_its_name_is_free() -> Done {
    common::setup_log();
    let (own, at) = Host::new().start(listener()?);
    let agent = agent::<PageTcp<false>>(&temp_store()).await?;
    let mut page = Window::open(agent).await?;
    let name = username("gone");
    page.register(at, &name, PASSWORD).await??;
    let cid = page.sign_in(at, &name, &password_offer()).await??;
    stop(own).await;
    // As the page does: it signs the account out first, which needs no answer from the server.
    page.disconnect(cid).await?;
    let request_id = Uuid::new_v4();
    let remove = InternalServiceRequest::RemoveLocalAccount { request_id, cid };
    let answer = asks(&mut page, remove).await?;
    let removed = matches!(
        answer,
        InternalServiceResponse::RemoveLocalAccountSuccess(_)
    );
    assert!(removed, "{answer:?}");
    lent_nothing(&mut page).await?;
    let (_server, at) = Host::new().start(TcpListener::bind(at)?);
    let again = page.register(at, &name, PASSWORD).await??;
    assert_eq!(again.cid, cid);
    assert_eq!(lent_to(&mut page).await?, BTreeSet::from([cid]));
    Ok(())
}
