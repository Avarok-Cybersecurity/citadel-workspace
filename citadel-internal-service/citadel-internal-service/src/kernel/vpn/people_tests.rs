use super::*;
use crate::kernel::conversations::kv::MemoryKv;
use citadel_internal_service_types::vpn::{VpnRecords, VpnRecordsChoice};

fn terms(identity: &str) -> Terms {
    Terms {
        identity: identity.into(),
    }
}

const STATED: RecordsOffer = RecordsOffer { on: true, days: 7 };

#[test]
fn a_persons_row_has_the_contacts_name_and_says_whether_it_was_agreed_to() {
    let sam = PersonOffer {
        cid: 9,
        name: "sam".into(),
        terms: terms("ab"),
        states: STATED,
    };
    let row = |consents: &Consents| rows(std::slice::from_ref(&sam), consents).remove(0);
    let new = row(&Consents::default());
    assert_eq!((new.label.as_str(), new.agreed), ("sam", false));
    assert_eq!(new.source, VpnServerSource::Person);
    assert_eq!(new.records, VpnRecords::Connections { days: 7 });
    let agree = |terms| super::super::consents::agree_person(Consents::default(), 9, terms);
    assert!(row(&agree(terms("ab"))).agreed);
    assert!(!row(&agree(terms("cd"))).agreed, "another identity");
    assert_eq!((new.states.on, new.records_due), (true, Some(7)));
    let mine = MyRecords::default().agree(9, 7);
    let agreed = Consents {
        records: mine,
        ..agree(terms("ab"))
    };
    assert_eq!(row(&agreed).records_due, None);
}

#[test]
fn an_automatic_choice_names_no_person_not_even_one_agreed_to() {
    let sam = PersonOffer {
        cid: 9,
        name: "sam".into(),
        terms: terms("ab"),
        states: STATED,
    };
    let consents = super::super::consents::agree_person(Consents::default(), 9, sam.terms.clone());
    let rows = rows(&[sam], &consents);
    assert_eq!(
        super::super::tunnel::handle::automatic_server(true, &rows),
        None
    );
}

/// Control: make the watch anew in `read`, and a running tunnel never hears of a change.
#[tokio::test]
async fn a_running_tunnel_hears_of_a_changed_choice_and_of_nothing_else() {
    let (people, store) = (People::default(), MemoryKv::default());
    let mut tunnel = people.records(1);
    people.read(1, &store).await;
    assert!(!tunnel.has_changed().unwrap(), "what it chose is the same");
    let off = Consents {
        records: MyRecords::default().choose(VpnRecordsChoice::Off),
        ..Consents::default()
    };
    consents::save(&store, &off).await.unwrap();
    people.read(1, &store).await;
    assert_eq!(*tunnel.borrow_and_update(), off.records);
    assert_eq!(*people.records(2).borrow(), MyRecords::default());
}
