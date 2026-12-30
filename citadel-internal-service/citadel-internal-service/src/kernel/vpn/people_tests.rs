use super::*;
use citadel_internal_service_types::vpn::VpnRecords;

fn terms(identity: &str, records: Records) -> Terms {
    Terms {
        identity: identity.into(),
        records,
    }
}

const WEEK: Records = Records::Connections { days: 7 };
const MONTH: Records = Records::Connections { days: 30 };

const STATED: RecordsOffer = RecordsOffer { on: true, days: 7 };

#[test]
fn an_agreement_covers_the_same_identity_keeping_no_more() {
    let covers = |agreed, now| terms("ab", agreed).cover(&terms("ab", now));
    assert!(covers(Records::Counts, Records::Counts));
    assert!(covers(WEEK, WEEK));
    assert!(covers(MONTH, WEEK), "fewer days");
    assert!(covers(WEEK, Records::Counts), "no connections");
    assert!(!covers(Records::Counts, WEEK), "connections kept");
    assert!(!covers(WEEK, MONTH), "more days");
    let another = terms("cd", Records::Counts);
    assert!(!terms("ab", Records::Counts).cover(&another));
}

#[test]
fn a_persons_row_has_the_contacts_name_and_says_whether_it_was_agreed_to() {
    let sam = PersonOffer {
        cid: 9,
        name: "sam".into(),
        terms: terms("ab", WEEK),
        states: STATED,
    };
    let row = |consents: &Consents| rows(std::slice::from_ref(&sam), consents).remove(0);
    let new = row(&Consents::default());
    assert_eq!((new.label.as_str(), new.agreed), ("sam", false));
    assert_eq!(new.source, VpnServerSource::Person);
    assert_eq!(new.records, VpnRecords::Connections { days: 7 });
    let agree = |terms| super::super::consents::agree_person(Consents::default(), 9, terms);
    assert!(row(&agree(terms("ab", WEEK))).agreed);
    assert!(!row(&agree(terms("cd", WEEK))).agreed, "another identity");
    assert!(!row(&agree(terms("ab", Records::Counts))).agreed);
}

#[test]
fn an_automatic_choice_names_no_person_not_even_one_agreed_to() {
    let sam = PersonOffer {
        cid: 9,
        name: "sam".into(),
        terms: terms("ab", Records::Counts),
        states: STATED,
    };
    let consents = super::super::consents::agree_person(Consents::default(), 9, sam.terms.clone());
    let rows = rows(&[sam], &consents);
    assert_eq!(
        super::super::tunnel::handle::automatic_server(true, &rows),
        None
    );
}
