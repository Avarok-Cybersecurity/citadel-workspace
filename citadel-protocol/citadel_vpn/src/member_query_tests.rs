use super::*;
use crate::offer::sample_offer;
use crate::VpnHelloBody;

#[test]
fn an_advertised_node_hears_each_accounts_verdict() {
    let verdicts = answer(&[1, 2, 3], true, |cid| cid != 2);
    let each = BTreeMap::from([(1, true), (2, false), (3, true)]);
    assert_eq!(verdicts, Verdicts::Each(each));
}

#[test]
fn a_node_not_advertised_hears_nothing_about_any_account() {
    let verdicts = answer(&[1], false, |_| panic!("asked about an account"));
    assert_eq!(verdicts, Verdicts::NotAdvertised);
}

#[test]
fn more_than_the_cap_is_refused_whole() {
    let at_cap: Vec<u64> = (0..MAX_ASKED as u64).collect();
    assert!(matches!(answer(&at_cap, true, |_| true), Verdicts::Each(e) if e.len() == MAX_ASKED));
    let over: Vec<u64> = (0..=MAX_ASKED as u64).collect();
    let refused = Verdicts::TooMany {
        asked: MAX_ASKED as u32 + 1,
    };
    assert_eq!(answer(&over, true, |_| panic!("asked")), refused);
}

#[test]
fn a_body_with_every_field_added_since_round_trips() {
    let body = VpnHelloBody {
        offer: Some(sample_offer()),
        advertised: None,
        asks: Some(vec![5, 6]),
        verdicts: Some(Verdicts::Each(BTreeMap::from([(5, true)]))),
        server_key: Some(vec![7; 1952]),
    };
    assert_eq!(VpnHelloBody::decode(&body.encode()), Ok(body));
}

/// A body as a build from before the query writes it: the offer and the list, nothing after.
#[derive(Serialize)]
struct EarlierBody {
    offer: Option<crate::ServerOffer>,
    advertised: Option<crate::SignedAdvertisedList>,
}

#[test]
fn a_body_from_before_the_query_reads_as_asking_nothing() {
    let earlier = EarlierBody {
        offer: Some(sample_offer()),
        advertised: None,
    };
    let bytes = bincode::serialize(&earlier).unwrap();
    let body = VpnHelloBody::decode(&bytes).unwrap();
    assert_eq!(body.offer, Some(sample_offer()));
    assert_eq!(
        (body.asks, body.verdicts, body.server_key),
        (None, None, None)
    );
}

#[test]
fn an_earlier_build_reads_a_body_with_the_query_and_ignores_it() {
    let body = VpnHelloBody {
        offer: Some(sample_offer()),
        advertised: None,
        asks: Some(vec![5]),
        verdicts: None,
        server_key: None,
    };
    #[derive(Deserialize)]
    struct EarlierRead {
        offer: Option<crate::ServerOffer>,
        #[allow(dead_code)]
        advertised: Option<crate::SignedAdvertisedList>,
    }
    let read: EarlierRead = crate::codec::decode_bounded(&body.encode()).unwrap();
    assert_eq!(read.offer, Some(sample_offer()));
}
