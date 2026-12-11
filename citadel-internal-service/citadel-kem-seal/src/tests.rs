use super::*;

const A: Scheme = Scheme {
    domain: b"test-scheme-a-v1",
    header: [0xA0, 0x01],
};
const B: Scheme = Scheme {
    domain: b"test-scheme-b-v1",
    header: [0xB0, 0x01],
};
const MSG: &[u8] = b"a message";

fn pair(seed: u8) -> (Vec<u8>, Vec<u8>) {
    keypair([seed; KEYGEN_RANDOM_LEN])
}

#[test]
fn a_sealed_message_opens_with_its_key_and_bound_bytes_and_hides_the_message() {
    let (public, secret) = pair(1);
    assert_eq!(
        (public.len(), secret.len()),
        (PUBLIC_KEY_LEN, SECRET_KEY_LEN)
    );
    let sealed = A
        .seal(&public, MSG, b"bound", [2; SEAL_RANDOM_LEN])
        .unwrap();
    assert_eq!(sealed.len(), A.overhead() + MSG.len());
    assert!(!sealed.windows(MSG.len()).any(|w| w == MSG));
    assert_eq!(A.open(&secret, &sealed, b"bound").unwrap(), MSG);
}

/// Control: leave `bound` out of the AAD in `aad` → the other-bound open succeeds.
#[test]
fn bound_bytes_are_authenticated() {
    let (public, secret) = pair(1);
    let sealed = A.seal(&public, MSG, b"header 1", [2; 32]).unwrap();
    assert_eq!(
        A.open(&secret, &sealed, b"header 2"),
        Err(OpenError::Rejected)
    );
}

/// Control: drop `self.domain` from the KDF → B opens A's message once headers match.
#[test]
fn one_schemes_seal_is_never_anothers() {
    let (public, secret) = pair(1);
    let sealed = A.seal(&public, MSG, b"", [2; 32]).unwrap();
    assert_eq!(B.open(&secret, &sealed, b""), Err(OpenError::NotSealed));
    let same_header = Scheme {
        domain: B.domain,
        header: A.header,
    };
    assert_eq!(
        same_header.open(&secret, &sealed, b""),
        Err(OpenError::Rejected)
    );
}

#[test]
fn another_key_cannot_open_it_and_an_altered_seal_is_rejected() {
    let (public, _) = pair(1);
    let (_, other) = pair(9);
    let (_, secret) = pair(1);
    let sealed = A.seal(&public, MSG, b"", [2; 32]).unwrap();
    assert_eq!(A.open(&other, &sealed, b""), Err(OpenError::Rejected));
    for at in [2, 2 + CIPHERTEXT_LEN - 1, sealed.len() - 1] {
        let mut bent = sealed.clone();
        bent[at] ^= 1;
        assert_eq!(
            A.open(&secret, &bent, b""),
            Err(OpenError::Rejected),
            "byte {at}"
        );
    }
}

#[test]
fn a_bad_public_key_and_a_short_seal_are_refused() {
    assert_eq!(
        A.seal(&[0; 10], MSG, b"", [2; 32]),
        Err(SealError::BadPublicKey)
    );
    let (_, secret) = pair(1);
    assert_eq!(
        A.open(&secret, &[0xA0, 0x01, 0], b""),
        Err(OpenError::NotSealed)
    );
}

/// The wake notice's scheme (citadel-wake-seal) through this crate seals byte for byte what
/// citadel-wake-seal sealed before it shared the construction: SHA3-256 of its seal of the
/// Fetch{up_to: 5} notice to keypair([1; 64]) with randomness [2; 32], measured there.
#[test]
fn the_wake_scheme_seals_exactly_what_citadel_wake_seal_did() {
    const WAKE: Scheme = Scheme {
        domain: b"citadel-wake-seal-v1",
        header: [0xC5, 0x01],
    };
    const NOTICE: [u8; 6] = [0x01, 0x81, 0x82, 0x00, 0x81, 0x05];
    let (public, _) = pair(1);
    let sealed = WAKE
        .seal(&public, &NOTICE, b"", [2; SEAL_RANDOM_LEN])
        .unwrap();
    let digest: [u8; 32] = Sha3_256::digest(&sealed).into();
    let hex: alloc::string::String = digest.iter().map(|b| alloc::format!("{b:02x}")).collect();
    assert_eq!(
        hex,
        "319bb030a0f48d63ddeff3e9adc3d330c9f32d39c9b325e596715ece1210fb77"
    );
}

#[test]
fn a_secret_key_names_its_own_public_key_and_a_damaged_one_is_refused() {
    let (public, secret) = pair(3);
    assert_eq!(public_key_of(&secret), Ok(public));

    let mut swapped_public = secret.clone();
    swapped_public[1152] ^= 1;
    assert_eq!(public_key_of(&swapped_public), Err(OpenError::BadSecretKey));
    let mut damaged_hash = secret.clone();
    damaged_hash[2336] ^= 1;
    assert_eq!(public_key_of(&damaged_hash), Err(OpenError::BadSecretKey));
    assert_eq!(public_key_of(&secret[1..]), Err(OpenError::BadSecretKey));
}
