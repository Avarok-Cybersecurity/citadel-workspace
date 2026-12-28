use super::list::KEPT;
use super::*;
use crate::kernel::p2p_kex::pins::MemoryPeerKeyStore;
use citadel_internal_service_types::{HandoverRefusal, RecordCopy, RecordCopyOutcome::*};

fn asker(origin: &str) -> Asker {
    Asker {
        origin: Some(origin.to_string()),
        user_agent: Some(format!("Browser\n{}", "x".repeat(400))),
    }
}

fn refusal() -> RecordCopyOutcome {
    Refused {
        reason: HandoverRefusal::Store,
        detail: None,
        taking: false,
    }
}

async fn rows(copies: &Copies) -> Vec<RecordCopy> {
    copies.shown(Uuid::nil()).await.unwrap().copies
}

#[tokio::test]
async fn a_connection_has_one_row_for_each_outcome_and_a_renewal_moves_its_last_time() {
    let copies = Copies::default();
    let store = Arc::new(MemoryPeerKeyStore::default());
    copies.open_in(store, 5).await.unwrap();
    let conn = Uuid::new_v4();
    for (outcome, at) in [(Lent, 10), (Taken, 11), (Lent, 12)] {
        copies
            .note(conn, asker("https://a.example"), outcome, at)
            .await;
    }
    copies
        .note(Uuid::new_v4(), asker("https://a.example"), Lent, 13)
        .await;
    let rows = rows(&copies).await;
    let times: Vec<_> = rows.iter().map(|row| (row.first_ms, row.last_ms)).collect();
    assert_eq!(times, [(13, 13), (10, 12), (11, 11)], "latest first");
    let said = rows[0].user_agent.as_deref().unwrap();
    assert!(
        said.chars().count() == 256 && !said.contains('\n'),
        "{said:?}"
    );
    assert_eq!(copies.shown(Uuid::nil()).await.unwrap().since_ms, 5);
}

#[tokio::test]
async fn refusals_push_no_copy_out_of_the_list() {
    let copies = Copies::default();
    let store = Arc::new(MemoryPeerKeyStore::default());
    copies.open_in(store, 0).await.unwrap();
    copies
        .note(Uuid::new_v4(), asker("https://a.example"), Lent, 1)
        .await;
    for at in 2..200 {
        copies
            .note(Uuid::new_v4(), asker("https://b.example"), refusal(), at)
            .await;
    }
    let rows = rows(&copies).await;
    assert_eq!(rows.len(), KEPT + 1);
    assert_eq!(rows.iter().filter(|row| row.outcome == Lent).count(), 1);
}

#[tokio::test]
async fn the_list_is_there_after_a_restart_and_a_renewal_is_not_saved_each_time() {
    let store = Arc::new(MemoryPeerKeyStore::default());
    let before = Copies::default();
    before.open_in(store.clone(), 1).await.unwrap();
    let conn = Uuid::new_v4();
    before
        .note(conn, asker("https://a.example"), Lent, 10)
        .await;
    let written = store.load().await.unwrap();
    before
        .note(conn, asker("https://a.example"), Lent, 20)
        .await;
    assert_eq!(store.load().await.unwrap(), written);
    before
        .note(conn, asker("https://a.example"), Lent, 60_010)
        .await;
    let after = Copies::default();
    after.open_in(store, 70_000).await.unwrap();
    after
        .note(conn, asker("https://a.example"), Lent, 70_001)
        .await;
    let rows = rows(&after).await;
    let times: Vec<_> = rows.iter().map(|row| (row.first_ms, row.last_ms)).collect();
    assert_eq!(times, [(70_001, 70_001), (10, 60_010)]);
    assert_eq!(after.shown(Uuid::nil()).await.unwrap().since_ms, 1);
}

#[test]
fn a_notice_names_the_accounts_and_the_page_and_there_is_none_without_an_account() {
    let taken = |cid: u64, name: &str| told::Taken {
        cid,
        username: name.into(),
        server_host: None,
    };
    assert!(told::notice(&[], Some("https://a.example")).is_none());
    let two = [taken(7, "alice"), taken(8, "bob")];
    let notice = told::notice(&two, Some("https://a.example")).unwrap();
    assert_eq!(notice.title, "2 accounts were handed to Citadel Agent");
    assert!(notice
        .body
        .contains("https://a.example handed over alice, bob."));
}
