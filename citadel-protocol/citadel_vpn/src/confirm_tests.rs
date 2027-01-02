use super::*;
use crate::offer::sample_offer;
use crate::VpnHelloBody;

fn body() -> VpnHelloBody {
    VpnHelloBody {
        offer: Some(sample_offer()),
        ..VpnHelloBody::default()
    }
}

#[test]
fn a_body_with_every_field_round_trips() {
    let words = [
        (5, Word::Yes { in_rooms: true }),
        (6, Word::No),
        (7, Word::Withdrawn),
    ];
    let body = VpnHelloBody {
        account: Some(AccountSays {
            round: 3,
            confirm_me_to: [5, 6].into(),
            offered_in: vec!["room-1".into()],
        }),
        server: Some(ServerSays {
            heard: 3,
            confirmed: words.into(),
            entitled: [5, 9].into(),
        }),
        server_key: Some(vec![7; 1952]),
        workspace_records: Some(true),
        ..body()
    };
    assert_eq!(VpnHelloBody::decode(&body.encode()), Ok(body));
}

/// A body as a build that reads and writes the offer and the list alone has it.
#[derive(Serialize, Deserialize)]
struct EarlierBody {
    offer: Option<crate::ServerOffer>,
    advertised: Option<crate::SignedAdvertisedList>,
}

#[test]
fn a_body_with_the_offer_and_the_list_alone_asks_and_answers_nothing() {
    let earlier = EarlierBody {
        offer: Some(sample_offer()),
        advertised: None,
    };
    let bytes = bincode::serialize(&earlier).unwrap();
    assert_eq!(VpnHelloBody::decode(&bytes), Ok(body()));
}

#[test]
fn a_build_that_reads_the_offer_and_the_list_alone_still_reads_them() {
    let body = VpnHelloBody {
        account: Some(AccountSays::default()),
        ..body()
    };
    let read: EarlierBody = crate::codec::decode_bounded(&body.encode()).unwrap();
    assert_eq!(read.offer, Some(sample_offer()));
}

/// The largest answer a computer can be sent fits in a `Hello` beside its own offer.
#[test]
fn a_full_answer_fits_in_a_hello() {
    let yes = Word::Yes { in_rooms: true };
    let confirmed = (0..MAX_CONFIRMED as u64).map(|cid| (cid, yes)).collect();
    let body = VpnHelloBody {
        server: Some(ServerSays {
            heard: 1,
            confirmed,
            entitled: (0..MAX_CONFIRMED as u64).collect(),
        }),
        ..body()
    };
    assert!(body.encode().len() < 8 * 1024, "{}", body.encode().len());
}

/// One answer may go missing without a word running out.
#[test]
fn a_word_outlasts_one_answer_that_does_not_come() {
    assert!(ASK_AGAIN_EVERY * 2 <= WORD_GOOD_FOR);
}
