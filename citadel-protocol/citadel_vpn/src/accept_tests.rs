use crate::accept::*;
use crate::list::{AdvertisedEntry, AdvertisedList, SignedAdvertisedList};
use crate::offer::{sample_offer, Records};

const WS: [u8; 32] = [9; 32];

fn list(serial: u64, expires_ms: u64) -> SignedAdvertisedList {
    let list = AdvertisedList {
        workspace: WS,
        serial,
        issued_ms: 0,
        expires_ms,
        entries: vec![entry()],
    };
    SignedAdvertisedList {
        list_bytes: list.encode(),
        signature: b"sig".to_vec(),
    }
}

fn entry() -> AdvertisedEntry {
    AdvertisedEntry {
        cid: 5,
        label: "Frankfurt".into(),
        region: None,
        roles: 4,
        identity_fingerprint: [1; 32],
        offer_digest: sample_offer().digest(),
        records: sample_offer().records,
    }
}

fn good_sig(bytes: &[u8], sig: &[u8]) -> bool {
    sig == b"sig" && !bytes.is_empty()
}

#[test]
fn a_good_list_is_accepted_and_each_check_refuses_on_its_own() {
    assert!(accept_list(&list(3, 100), WS, Some(3), 50, good_sig).is_ok());
    assert_eq!(
        accept_list(&list(3, 100), WS, None, 50, |_, _| false),
        Err(ListRefusal::BadSignature)
    );
    assert_eq!(
        accept_list(&list(2, 100), WS, Some(3), 50, good_sig),
        Err(ListRefusal::OldSerial { got: 2, last: 3 })
    );
    assert_eq!(
        accept_list(&list(3, 100), WS, None, 100, good_sig),
        Err(ListRefusal::Expired {
            expires_ms: 100,
            now_ms: 100
        })
    );
    assert_eq!(
        accept_list(&list(3, 100), [0; 32], None, 50, good_sig),
        Err(ListRefusal::OtherWorkspace)
    );
}

#[test]
fn the_signature_is_checked_before_anything_is_decoded() {
    let garbage = SignedAdvertisedList {
        list_bytes: vec![0xff; 3],
        signature: vec![],
    };
    assert_eq!(
        accept_list(&garbage, WS, None, 0, |_, _| false),
        Err(ListRefusal::BadSignature)
    );
    assert!(matches!(
        accept_list(&garbage, WS, None, 0, |_, _| true),
        Err(ListRefusal::Unreadable(_))
    ));
}

#[test]
fn an_entry_must_match_what_the_node_itself_proves_and_says() {
    let offer = sample_offer();
    assert_eq!(usable_entry(&entry(), [1; 32], true, &offer), Ok(()));
    assert_eq!(
        usable_entry(&entry(), [2; 32], true, &offer),
        Err(EntryRefusal::IdentityMismatch)
    );
    assert_eq!(
        usable_entry(&entry(), [1; 32], false, &offer),
        Err(EntryRefusal::NotServer)
    );
    let mut changed = offer;
    changed.records = Records::Connections { days: 30 };
    assert_eq!(
        usable_entry(&entry(), [1; 32], true, &changed),
        Err(EntryRefusal::OfferChanged)
    );
}
