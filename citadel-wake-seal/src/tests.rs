use super::*;

/// The Fetch{up_to: 5} notice (deploy/tenant-worker/control/push/notice.mjs).
const NOTICE: [u8; 6] = [0x01, 0x81, 0x82, 0x00, 0x81, 0x05];

fn pair(seed: u8) -> (Vec<u8>, Vec<u8>) {
    keypair([seed; KEYGEN_RANDOM_LEN])
}

#[test]
fn a_sealed_notice_opens_with_its_key_and_hides_the_notice() {
    let (public, secret) = pair(1);
    assert_eq!(
        (public.len(), secret.len()),
        (PUBLIC_KEY_LEN, SECRET_KEY_LEN)
    );
    let sealed = seal(&public, &NOTICE, [2; SEAL_RANDOM_LEN]).unwrap();
    assert_eq!(sealed.len(), OVERHEAD + NOTICE.len());
    assert_eq!(&sealed[..2], &[MAGIC, VERSION]);
    assert!(
        !sealed.windows(NOTICE.len()).any(|w| w == NOTICE),
        "the notice must not appear in the clear"
    );
    assert_eq!(open(&secret, &sealed).unwrap(), NOTICE);
}

#[test]
fn each_seal_is_fresh() {
    let (public, _) = pair(1);
    assert_ne!(
        seal(&public, &NOTICE, [2; 32]).unwrap(),
        seal(&public, &NOTICE, [3; 32]).unwrap()
    );
}

#[test]
fn another_devices_key_cannot_open_it() {
    let (public, _) = pair(1);
    let (_, other) = pair(9);
    let sealed = seal(&public, &NOTICE, [2; 32]).unwrap();
    assert_eq!(open(&other, &sealed), Err(OpenError::Rejected));
}

#[test]
fn an_altered_seal_is_rejected_wherever_it_was_altered() {
    let (public, secret) = pair(1);
    let sealed = seal(&public, &NOTICE, [2; 32]).unwrap();
    for at in [
        2,
        2 + CIPHERTEXT_LEN - 1,
        2 + CIPHERTEXT_LEN,
        sealed.len() - 1,
    ] {
        let mut altered = sealed.clone();
        altered[at] ^= 1;
        assert_eq!(
            open(&secret, &altered),
            Err(OpenError::Rejected),
            "byte {at}"
        );
    }
}

#[test]
fn a_notice_without_the_inner_layer_is_refused() {
    let (_, secret) = pair(1);
    assert_eq!(open(&secret, &NOTICE), Err(OpenError::NotSealed));
    let mut padded = NOTICE.to_vec();
    padded.resize(OVERHEAD + NOTICE.len(), 0);
    assert_eq!(open(&secret, &padded), Err(OpenError::NotSealed));
    let mut other_version = seal(&pair(1).0, &NOTICE, [2; 32]).unwrap();
    other_version[1] = VERSION + 1;
    assert_eq!(open(&secret, &other_version), Err(OpenError::NotSealed));
}

#[test]
fn keys_that_are_not_ml_kem_768_are_refused() {
    assert_eq!(
        seal(&[0u8; 32], &NOTICE, [2; 32]),
        Err(SealError::BadPublicKey)
    );
    // The right length, but coefficients past the modulus (FIPS 203 §7.2's check).
    assert_eq!(
        check_public_key(&[0xFF; PUBLIC_KEY_LEN]),
        Err(SealError::BadPublicKey)
    );
    assert_eq!(check_public_key(&pair(1).0), Ok(()));
    assert_eq!(
        open(&[0u8; 32], &seal(&pair(1).0, &NOTICE, [2; 32]).unwrap()),
        Err(OpenError::BadSecretKey)
    );
}
