use super::*;
use citadel_sdk::prelude::device_pairing::JoiningDevice;

fn joining() -> JoiningDevice {
    JoiningDevice::new(AccountSigningKey::from_seed([4; 32]), None, 1_000).unwrap()
}

#[test]
fn a_qr_text_reads_back_as_its_code_and_origin() {
    let code = joining().code();
    let text = qr_text(&code, "https://acme.example");
    assert!(text.starts_with("citadel-pair:1:"));
    assert_eq!(parse_qr(&text), Ok((code, "https://acme.example".into())));
}

/// Control: drop the prefix check in `parse_qr` → the other scheme parses and this fails.
#[test]
fn a_qr_text_of_another_kind_is_refused() {
    let code = joining().code();
    let other = qr_text(&code, "x").replace("citadel-pair:1:", "citadel-pair:2:");
    assert!(parse_qr(&other).is_err());
    assert!(parse_qr("citadel-pair:1:@x").is_err());
    assert!(parse_qr("https://acme.example").is_err());
}

#[test]
fn an_offer_blob_round_trips_and_a_foreign_version_is_refused() {
    let blob = OfferBlob {
        offer: joining().offer().clone(),
        label: "phone".into(),
    };
    let text = encode_b64(&blob).unwrap();
    assert_eq!(decode_b64::<OfferBlob>(&text, "offer"), Ok(blob.clone()));
    let mut bytes = encode(&blob).unwrap();
    bytes[0] = 9;
    assert!(decode::<OfferBlob>(&bytes, "offer").is_err());
    assert!(decode_b64::<OfferBlob>("!!", "offer").is_err());
}
