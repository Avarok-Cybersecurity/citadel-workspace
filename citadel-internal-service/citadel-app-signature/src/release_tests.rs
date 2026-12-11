//! Each refusal of `verify_release`, each beside its control: the same release with only that
//! fault removed is accepted, so every test can fail.
use crate::authority::AuthoredRelease;
use crate::release::{verify_release, Artefact, FetchedRelease, ReleaseRefusal};
use crate::{sha256, AppSigningKey, ArtifactDigests, Refusal, SEED_LEN};

// Fixture seeds: fixed so a failure is reproducible. None is, or derives, a real key.
const AUTHOR: [u8; SEED_LEN] = [7; SEED_LEN];
const IMPOSTOR: [u8; SEED_LEN] = [9; SEED_LEN];
const AUTHORITY: [u8; SEED_LEN] = [11; SEED_LEN];
const ID: &str = "com.acme.kanban";
const VERSION: &str = "1.4.0";
const MANIFEST: &[u8] = br#"{"format":2,"id":"com.acme.kanban","version":"1.4.0"}"#;
const WASM: &[u8] = b"\0asm\x01\0\0\0";
const FONT: &[u8] = b"a font";

/// A release as the registry serves it, owned, so a test can change one part.
struct Fixture {
    manifest: Vec<u8>,
    author_key: String,
    author_signature: String,
    countersignature: Option<String>,
    files: Vec<(&'static str, [u8; 32], Vec<u8>)>,
}

/// `author` signs the manifest, naming `named_key` as its publisher; the authority countersigns.
fn release_by(author: &[u8; SEED_LEN], named_key: &str) -> Fixture {
    let author_signature = AppSigningKey::from_seed(author)
        .sign(ID, VERSION, &ArtifactDigests::of(MANIFEST, WASM))
        .unwrap();
    let mut fixture = Fixture {
        manifest: MANIFEST.to_vec(),
        author_key: named_key.to_string(),
        author_signature,
        countersignature: None,
        files: vec![
            ("app.wasm", sha256(WASM), WASM.to_vec()),
            ("fonts/a.woff2", sha256(FONT), FONT.to_vec()),
        ],
    };
    let countersignature = AppSigningKey::from_seed(&AUTHORITY)
        .countersign(&authored(&fixture))
        .unwrap();
    fixture.countersignature = Some(countersignature);
    fixture
}

fn valid() -> Fixture {
    release_by(&AUTHOR, &key(&AUTHOR))
}

fn key(seed: &[u8; SEED_LEN]) -> String {
    AppSigningKey::from_seed(seed).public_key_hex()
}

fn authored(f: &Fixture) -> AuthoredRelease<'_> {
    AuthoredRelease {
        id: ID,
        version: VERSION,
        manifest: &f.manifest,
        author_key: &f.author_key,
        author_signature: &f.author_signature,
    }
}

/// Verifies `f` with the authority's key and `recorded` as the list's author for the id.
fn check(f: &Fixture, recorded: Option<&str>) -> Result<(), ReleaseRefusal> {
    let artefacts: Vec<Artefact<'_>> = f
        .files
        .iter()
        .map(|(name, digest, bytes)| Artefact {
            name,
            sha256: *digest,
            bytes,
        })
        .collect();
    let release = FetchedRelease {
        authored: authored(f),
        countersignature: f.countersignature.as_deref(),
        entry_sha256: sha256(WASM),
        artefacts: &artefacts,
    };
    verify_release(&key(&AUTHORITY), recorded, &release)
}

#[test]
fn a_release_signed_by_its_recorded_author_and_countersigned_is_accepted() {
    assert_eq!(check(&valid(), Some(&key(&AUTHOR))), Ok(()));
}

#[test]
fn a_release_signed_by_another_author_than_it_names_is_refused() {
    let forged = release_by(&IMPOSTOR, &key(&AUTHOR));
    assert_eq!(
        check(&forged, Some(&key(&AUTHOR))),
        Err(ReleaseRefusal::AuthorSignature(Refusal::Invalid))
    );
    assert_eq!(
        check(&release_by(&AUTHOR, &key(&AUTHOR)), Some(&key(&AUTHOR))),
        Ok(())
    );
}

#[test]
fn a_release_without_a_countersignature_is_refused() {
    let mut bare = valid();
    bare.countersignature = None;
    assert_eq!(
        check(&bare, Some(&key(&AUTHOR))),
        Err(ReleaseRefusal::NoCountersignature)
    );
    bare.countersignature = valid().countersignature;
    assert_eq!(check(&bare, Some(&key(&AUTHOR))), Ok(()));
}

#[test]
fn a_countersignature_by_another_key_than_the_authority_is_refused() {
    let mut other = valid();
    other.countersignature = Some(
        AppSigningKey::from_seed(&IMPOSTOR)
            .countersign(&authored(&other))
            .unwrap(),
    );
    assert_eq!(
        check(&other, Some(&key(&AUTHOR))),
        Err(ReleaseRefusal::Countersignature(Refusal::Invalid))
    );
}

#[test]
fn a_manifest_changed_after_signing_is_refused_at_the_countersignature() {
    let mut tampered = valid();
    let at = tampered.manifest.len() - 3;
    tampered.manifest[at] = b'9';
    assert_eq!(
        check(&tampered, Some(&key(&AUTHOR))),
        Err(ReleaseRefusal::Countersignature(Refusal::Invalid))
    );
    tampered.manifest = MANIFEST.to_vec();
    assert_eq!(check(&tampered, Some(&key(&AUTHOR))), Ok(()));
}

#[test]
fn a_manifest_changed_and_countersigned_again_is_refused_at_the_author_signature() {
    // The authority countersigns what it is given; the author's signature still binds the bytes.
    let mut tampered = valid();
    tampered.manifest.push(b' ');
    tampered.countersignature = Some(
        AppSigningKey::from_seed(&AUTHORITY)
            .countersign(&authored(&tampered))
            .unwrap(),
    );
    assert_eq!(
        check(&tampered, Some(&key(&AUTHOR))),
        Err(ReleaseRefusal::AuthorSignature(Refusal::Invalid))
    );
}

#[test]
fn a_downloaded_file_whose_digest_differs_is_refused() {
    let mut swapped = valid();
    swapped.files[1].2 = b"another font".to_vec();
    assert_eq!(
        check(&swapped, Some(&key(&AUTHOR))),
        Err(ReleaseRefusal::ArtefactDigest {
            name: "fonts/a.woff2".to_string()
        })
    );
    swapped.files[1].2 = FONT.to_vec();
    assert_eq!(check(&swapped, Some(&key(&AUTHOR))), Ok(()));
}

#[test]
fn a_release_whose_signed_entry_module_is_not_among_its_files_is_refused() {
    let mut missing = valid();
    missing.files.remove(0);
    assert_eq!(
        check(&missing, Some(&key(&AUTHOR))),
        Err(ReleaseRefusal::EntryNotListed)
    );
}

#[test]
fn an_author_key_the_list_does_not_record_for_the_app_is_refused() {
    // Properly signed and countersigned, by an author the list records for some other app.
    let other_author = release_by(&IMPOSTOR, &key(&IMPOSTOR));
    assert_eq!(
        check(&other_author, Some(&key(&AUTHOR))),
        Err(ReleaseRefusal::AuthorNotRecordedForApp)
    );
    assert_eq!(check(&other_author, Some(&key(&IMPOSTOR))), Ok(()));
}

#[test]
fn an_app_the_list_records_no_author_for_is_refused() {
    assert_eq!(check(&valid(), None), Err(ReleaseRefusal::NoRecordedAuthor));
    assert_eq!(check(&valid(), Some(&key(&AUTHOR))), Ok(()));
}

#[test]
fn the_signature_steps_alone_need_no_files_and_still_refuse_a_foreign_author() {
    use crate::release::verify_signed_release;
    let ok = valid();
    let run = |f: &Fixture, recorded: &str| {
        verify_signed_release(
            &key(&AUTHORITY),
            Some(recorded),
            &authored(f),
            f.countersignature.as_deref(),
            sha256(WASM),
        )
    };
    assert_eq!(run(&ok, &key(&AUTHOR)), Ok(()));
    assert_eq!(
        run(&release_by(&IMPOSTOR, &key(&IMPOSTOR)), &key(&AUTHOR)),
        Err(ReleaseRefusal::AuthorNotRecordedForApp)
    );
}
