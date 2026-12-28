//! An account deleted in the browser while the installed agent was away is removed there once the
//! browser says so, under the account's own signature.

use crate::a_removed_account_leaves_nothing_to_the_next::on_disk;
use crate::handover::shows::asks;
use crate::handover::Done;
use crate::removal::{
    accounts_on, copy_for, file_key_of, gives, handed_over, has_file_key, held, key_of, made_again,
    newer, note, now_ms, settles, statement, was_away,
};
use citadel_internal_service_test_common::pq::{username, PASSWORD};
use citadel_internal_service_test_common::pq_accounts::password_offer;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_types::{
    AccountRecord, AccountRecordKey, InternalServiceRequest, InternalServiceResponse,
    KeptConversation, KeptMessagesAnswer, KeptMessagesStep, KeptMessagesTaken, RecordGeneration,
};
use citadel_sdk::prelude::AccountSigningKey;
use uuid::Uuid;

async fn it_goes_and_the_others_stay<const CHECKED: bool>() -> Done {
    let held = held::<CHECKED>().await?;
    let mut page = Window::open(held.agent).await?;
    let other = username("other");
    page.register(held.server, &other, PASSWORD).await??;
    let stays = page
        .sign_in(held.server, &other, &password_offer())
        .await??;
    page.disconnect(stays).await?;
    assert!(on_disk(&held.store, held.said.as_bytes())?);
    let conversations = format!("msgs_with_peer_{}_with_", held.cid);
    assert!(on_disk(&held.store, conversations.as_bytes())?);

    // As the browser's own agent exports it: gone there.
    let gone = AccountRecord {
        key: AccountRecordKey::Account { cid: held.cid },
        generation: RecordGeneration {
            lease: now_ms(),
            seq: 2,
        },
        bytes: None,
    };
    let note = held.note();
    let settled = handed_over(&mut page, vec![gone], vec![note.clone()]).await?;
    assert_eq!(settled, [settles(&note)]);
    assert_eq!(accounts_on(&mut page).await?, [stays]);
    assert!(!on_disk(&held.store, held.said.as_bytes())?);
    assert!(!on_disk(&held.store, conversations.as_bytes())?);
    // Any other browser that follows the agent is told that it is gone.
    let copy = copy_for(&mut page).await?.records;
    let its = AccountRecordKey::Account { cid: held.cid };
    let told = copy.iter().find(|one| one.key == its);
    assert!(told.is_some_and(|one| one.bytes.is_none()), "{told:?}");
    page.sign_in(held.server, &other, &password_offer())
        .await??;

    // Another browser has an older copy, which it says is newer.
    was_away(&held.store)?;
    let mut second = Window::open(held.agent).await?;
    handed_over(&mut second, newer(&held.copy), Vec::new()).await?;
    assert_eq!(accounts_on(&mut page).await?, [stays]);
    // Nor are its file keys taken, which another account of its name would have.
    let again = made_again(&held).await?;
    handed_over(&mut page, newer(&again), Vec::new()).await?;
    let here = copy_for(&mut page).await?.records;
    assert!(has_file_key(&here, &file_key_of(&again, held.cid)?));
    assert!(!has_file_key(&here, &file_key_of(&held.copy, held.cid)?));
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn it_goes_where_the_agent_knows_whose_program_connects() -> Done {
    it_goes_and_the_others_stay::<true>().await
}

#[tokio::test(flavor = "multi_thread")]
async fn it_goes_where_the_agent_does_not() -> Done {
    it_goes_and_the_others_stay::<false>().await
}

/// What `page` makes of a conversation the browser kept.
pub async fn takes_a_conversation(
    page: &mut Window,
    conversation: KeptConversation,
) -> Result<KeptMessagesAnswer, Box<dyn std::error::Error>> {
    let step = KeptMessagesStep::Take {
        conversation,
        from: 0,
        records: Vec::new(),
        sha256: None,
    };
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::KeptMessages { request_id, step };
    match asks(page, request).await? {
        InternalServiceResponse::KeptMessages(kept) => Ok(kept.answer),
        other => Err(format!("{other:?}").into()),
    }
}

async fn another_of_its_name_takes_its_place<const CHECKED: bool>() -> Done {
    let held = held::<CHECKED>().await?;
    let again = made_again(&held).await?;
    let new_key = key_of(held.cid, &again)?.public_key();
    let given = newer(&again);
    let mut page = Window::open(held.agent).await?;
    let left = asks(&mut page, gives(given.clone(), None)).await?;
    let InternalServiceResponse::AccountRecordsImported(left) = left else {
        return Err(format!("the others are not taken: {left:?}").into());
    };
    let its = AccountRecordKey::Account { cid: held.cid };
    assert!(!left.written.contains(&its), "without the note: {left:?}");

    let note = held.note();
    let settled = handed_over(&mut page, given, vec![note.clone()]).await?;
    assert_eq!(settled, [settles(&note)]);
    let here = copy_for(&mut page).await?.records;
    assert_eq!(key_of(held.cid, &here)?.public_key(), new_key);
    assert!(!on_disk(&held.store, held.said.as_bytes())?);

    // The note comes a second time, and then another browser with the account it was about.
    let settled = handed_over(&mut page, Vec::new(), vec![note.clone()]).await?;
    assert!(settled.contains(&settles(&note)));
    was_away(&held.store)?;
    let mut second = Window::open(held.agent).await?;
    handed_over(&mut second, newer(&held.copy), Vec::new()).await?;
    // So does one whose window has shown that it has the account that is here.
    was_away(&held.store)?;
    handed_over(&mut page, newer(&held.copy), Vec::new()).await?;
    let mut keys = newer(&held.copy);
    keys.retain(|one| one.key == AccountRecordKey::FileKeys);
    handed_over(&mut page, keys, Vec::new()).await?;
    let here = copy_for(&mut page).await?.records;
    assert_eq!(key_of(held.cid, &here)?.public_key(), new_key);
    assert!(has_file_key(&here, &file_key_of(&again, held.cid)?));
    assert!(!has_file_key(&here, &file_key_of(&held.copy, held.cid)?));

    // What was said in the old one is not the new one's, whoever brings it.
    let conversation = KeptConversation {
        cid: held.cid,
        peer_cid: held.peer,
    };
    let unknown = KeptMessagesAnswer::Taken(KeptMessagesTaken::Unknown);
    let more = KeptMessagesAnswer::Taken(KeptMessagesTaken::More);
    assert_eq!(
        takes_a_conversation(&mut second, conversation).await?,
        unknown
    );
    assert_eq!(takes_a_conversation(&mut page, conversation).await?, more);
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn another_takes_its_place_where_the_agent_knows_whose_program_connects() -> Done {
    another_of_its_name_takes_its_place::<true>().await
}

#[tokio::test(flavor = "multi_thread")]
async fn another_takes_its_place_where_the_agent_does_not() -> Done {
    another_of_its_name_takes_its_place::<false>().await
}

#[tokio::test(flavor = "multi_thread")]
async fn one_that_is_signed_in_stays_until_it_is_signed_out() -> Done {
    let held = held::<true>().await?;
    let mut page = Window::open(held.agent).await?;
    page.sign_in(held.server, &held.name, &password_offer())
        .await??;
    let note = held.note();
    assert_eq!(
        handed_over(&mut page, Vec::new(), vec![note.clone()]).await?,
        []
    );
    assert_eq!(accounts_on(&mut page).await?, [held.cid]);
    page.disconnect(held.cid).await?;
    let settled = handed_over(&mut page, Vec::new(), vec![note.clone()]).await?;
    assert_eq!(settled, [settles(&note)]);
    assert!(accounts_on(&mut page).await?.is_empty());
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn what_the_account_did_not_sign_removes_nothing() -> Done {
    let held = held::<false>().await?;
    let mut page = Window::open(held.agent).await?;
    let stranger = AccountSigningKey::generate();
    let day = 24 * 60 * 60 * 1000;

    let mut signed_by_another = held.note();
    signed_by_another.signature = note(&stranger, held.cid, signed_by_another.made_at_ms).signature;
    let mut another_label = held.note();
    another_label.signature = (held.key).sign(&statement(
        b"citadel-agent-account-copy-v1",
        1,
        &another_label,
    ));
    let mut another_act = held.note();
    another_act.signature = (held.key).sign(&statement(
        b"citadel-agent-account-removed-v1",
        2,
        &another_act,
    ));
    let old = note(&held.key, held.cid, now_ms() - 91 * day);
    let ahead = note(&held.key, held.cid, now_ms() + day);
    for (what, one) in [
        ("signed by another key", signed_by_another),
        ("another label", another_label),
        ("another act", another_act),
        ("too old", old),
        ("from tomorrow", ahead),
    ] {
        let settled = handed_over(&mut page, Vec::new(), vec![one]).await?;
        assert_eq!(settled, [], "{what}");
        assert_eq!(accounts_on(&mut page).await?, [held.cid], "{what}");
    }

    // One that is as it should be, of another account under that number: it is done with, as is
    // one of an account that is not here, and neither says which it is.
    let theirs = note(&stranger, held.cid, now_ms());
    let absent = note(&stranger, held.cid.wrapping_add(1), now_ms());
    let given = vec![theirs.clone(), absent.clone(), held.note()];
    let settled = handed_over(&mut page, Vec::new(), given).await?;
    assert_eq!(
        settled,
        [settles(&theirs), settles(&absent)],
        "one a number"
    );
    assert_eq!(accounts_on(&mut page).await?, [held.cid]);
    Ok(())
}
