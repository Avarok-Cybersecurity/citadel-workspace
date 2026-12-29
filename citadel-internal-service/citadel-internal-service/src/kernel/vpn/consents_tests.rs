use super::*;
use crate::kernel::conversations::kv::MemoryKv;

const OURS: &str = "fp-ours";
const OTHER: &str = "fp-other";

#[test]
fn an_agreement_holds_only_for_the_server_it_was_given_to() {
    let agreed = agree_workspace(Consents::default(), OURS, &[5, 6]);
    assert!(agreed.workspace_for(OURS).is_some());
    assert!(agreed.workspace_for(OTHER).is_none());
    assert!(!agreed.new_since_agreed(OURS, 5));
    assert!(agreed.new_since_agreed(OURS, 7));
    // Under another identity there is no agreement, so nothing is "new since" it.
    assert!(!agreed.new_since_agreed(OTHER, 7));
    assert!(withdraw_workspace(agreed).workspace.is_none());
}

#[test]
fn a_new_server_is_acknowledged_only_under_the_agreement() {
    let agreed = agree_workspace(Consents::default(), OURS, &[5]);
    let acknowledged = acknowledge(agreed.clone(), OURS, 7).expect("agreed");
    assert!(!acknowledged.new_since_agreed(OURS, 7));
    assert_eq!(acknowledge(agreed, OTHER, 7), None);
    assert_eq!(acknowledge(Consents::default(), OURS, 7), None);
}

fn terms() -> Terms {
    Terms {
        identity: "ab".into(),
        records: citadel_sdk::vpn::citadel_vpn::Records::Counts,
    }
}

#[test]
fn people_are_agreed_and_withdrawn_one_by_one() {
    let both = agree_person(agree_person(Consents::default(), 1, terms()), 2, terms());
    let one = withdraw_person(both, 1);
    assert_eq!(one.people.into_keys().collect::<Vec<_>>(), vec![2]);
}

#[tokio::test]
async fn consents_round_trip_and_an_unreadable_record_is_an_error() {
    let store = MemoryKv::default();
    assert_eq!(load(&store).await.unwrap(), Consents::default());
    let agreed = agree_person(agree_workspace(Consents::default(), OURS, &[5]), 9, terms());
    save(&store, &agreed).await.unwrap();
    assert_eq!(load(&store).await.unwrap(), agreed);
    store.set(CONSENTS_KEY, b"not json".to_vec()).await.unwrap();
    assert!(matches!(load(&store).await, Err(StoreError::Io(_))));
}
