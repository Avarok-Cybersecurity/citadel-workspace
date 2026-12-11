//! The authority's messages are fixed byte layouts under their own domains, and neither of its
//! signatures can stand in for the author's or for each other.
use crate::authority::{
    countersigned_message, list_message, verify_countersignature, verify_list, AuthoredRelease,
    COUNTERSIGNATURE_DOMAIN, LIST_DOMAIN,
};
use crate::{sha256, verify, AppSigningKey, ArtifactDigests, Refusal, SEED_LEN};

// Fixture seeds: fixed so a failure is reproducible. Neither is, or derives, a real key.
const AUTHOR: [u8; SEED_LEN] = [7; SEED_LEN];
const AUTHORITY: [u8; SEED_LEN] = [11; SEED_LEN];
const MANIFEST: &[u8] = br#"{"format":2}"#;
const WASM: &[u8] = b"\0asm\x01\0\0\0";

fn release(author_signature: &str, author_key: &str) -> Vec<u8> {
    countersigned_message(&AuthoredRelease {
        id: "a.b",
        version: "1.2.3",
        manifest: MANIFEST,
        author_key,
        author_signature,
    })
    .unwrap()
}

fn author_signature() -> (String, String) {
    let author = AppSigningKey::from_seed(&AUTHOR);
    let signature = author
        .sign("a.b", "1.2.3", &ArtifactDigests::of(MANIFEST, WASM))
        .unwrap();
    (signature, author.public_key_hex())
}

#[test]
fn the_countersigned_message_binds_the_manifest_the_author_signature_and_the_author_key() {
    let (signature, key) = author_signature();
    let mut expected = COUNTERSIGNATURE_DOMAIN.to_vec();
    expected.extend_from_slice(b"a.b\x001.2.3\0");
    expected.extend_from_slice(&sha256(MANIFEST));
    expected.extend_from_slice(&sha256(&hex::decode(&signature).unwrap()));
    expected.extend_from_slice(&sha256(&hex::decode(&key).unwrap()));
    assert_eq!(release(&signature, &key), expected);
}

#[test]
fn the_list_message_is_its_domain_and_the_digest_of_the_exact_bytes() {
    let mut expected = LIST_DOMAIN.to_vec();
    expected.extend_from_slice(&sha256(b"{}"));
    assert_eq!(list_message(b"{}"), expected);
}

#[test]
fn a_list_verifies_only_over_its_exact_bytes_and_only_by_the_authority() {
    let authority = AppSigningKey::from_seed(&AUTHORITY);
    let signature = authority.sign_list(b"{\"list_version\":3}");
    assert_eq!(
        verify_list(
            &authority.public_key_hex(),
            b"{\"list_version\":3}",
            &signature
        ),
        Ok(())
    );
    assert_eq!(
        verify_list(
            &authority.public_key_hex(),
            b"{\"list_version\":2}",
            &signature
        ),
        Err(Refusal::Invalid)
    );
    let author = AppSigningKey::from_seed(&AUTHOR).public_key_hex();
    assert_eq!(
        verify_list(&author, b"{\"list_version\":3}", &signature),
        Err(Refusal::Invalid)
    );
}

#[test]
fn no_signature_of_one_kind_verifies_as_another() {
    let authority = AppSigningKey::from_seed(&AUTHORITY);
    let (signature, key) = author_signature();
    let authored = AuthoredRelease {
        id: "a.b",
        version: "1.2.3",
        manifest: MANIFEST,
        author_key: &key,
        author_signature: &signature,
    };
    let countersignature = authority.countersign(&authored).unwrap();
    let authority_key = authority.public_key_hex();
    assert_eq!(
        verify_countersignature(&authority_key, &authored, &countersignature),
        Ok(())
    );
    // A countersignature is not an app signature, nor a list signature, by the same key.
    let digests = ArtifactDigests::of(MANIFEST, WASM);
    assert_eq!(
        verify(&authority_key, "a.b", "1.2.3", &digests, &countersignature),
        Err(Refusal::Invalid)
    );
    assert_eq!(
        verify_list(&authority_key, MANIFEST, &countersignature),
        Err(Refusal::Invalid)
    );
    // An author signature re-made by the authority's key is still not a countersignature.
    let as_author = authority.sign("a.b", "1.2.3", &digests).unwrap();
    assert_eq!(
        verify_countersignature(&authority_key, &authored, &as_author),
        Err(Refusal::Invalid)
    );
}
