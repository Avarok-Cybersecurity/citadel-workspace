//! A registry release is installed only if the authority signed the list and countersigned the
//! release, and the author the list records for the app signed it; each refusal beside a control.

use super::registry_authority::{
    pinned_key, registry_authority_key, verify_registry_offer, RegistryOffer, UNSET,
};
use super::test_manifests::{manifest, publisher, wasm, Spec};
use citadel_app_signature::authority::AuthoredRelease;
use citadel_app_signature::{fingerprint, sha256, AppSigningKey, ArtifactDigests};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_registry::SignedList;
use serde_json::json;

// Fixture seeds; none is, or derives, a real key.
const AUTHOR: u8 = 7;
const IMPOSTOR: u8 = 9;
const AUTHORITY: u8 = 11;

struct Release {
    manifest: Vec<u8>,
    author_signature: String,
    countersignature: String,
}

/// Version `version`, written naming `named`'s key and signed by `signer`, countersigned.
fn release(version: &'static str, named: u8, signer: u8) -> Release {
    let module = wasm(1, 64);
    let manifest = manifest(&Spec::new(version), &publisher(named), &module);
    let author_signature = publisher(signer)
        .sign(
            "com.acme.kanban",
            version,
            &ArtifactDigests::of(&manifest, &module),
        )
        .unwrap();
    let countersignature = publisher(AUTHORITY)
        .countersign(&AuthoredRelease {
            id: "com.acme.kanban",
            version,
            manifest: &manifest,
            author_key: &publisher(named).public_key_hex(),
            author_signature: &author_signature,
        })
        .unwrap();
    Release {
        manifest,
        author_signature,
        countersignature,
    }
}

/// The list naming `author` for the app, listing `listed`, yanking `yanked`, signed by `signer`.
fn list(
    author: u8,
    listed: &[&Release],
    versions: &[&str],
    yanked: &[&str],
    signer: u8,
) -> SignedList {
    let versions: Vec<_> = listed
        .iter()
        .zip(versions)
        .map(|(r, v)| json!({ "version": v, "manifest_sha256": hex::encode(sha256(&r.manifest)) }))
        .collect();
    let yanked: Vec<_> = yanked
        .iter()
        .map(|v| json!({ "version": v, "reason": "bad" }))
        .collect();
    let text = json!({ "format": 1, "list_version": 3, "apps": [
        { "id": "com.acme.kanban", "author_key": publisher(author).public_key_hex(), "versions": versions, "yanked": yanked }
    ]})
    .to_string();
    SignedList {
        signature: publisher(signer).sign_list(text.as_bytes()),
        list: text,
    }
}

fn check(release: &Release, list: &SignedList) -> Result<String, AppsRefusal> {
    let authority = publisher(AUTHORITY).public_key_hex();
    let offer = RegistryOffer {
        manifest_bytes: &release.manifest,
        author_signature: &release.author_signature,
        countersignature: &release.countersignature,
        list,
    };
    verify_registry_offer(Some(&authority), &offer, &[]).map(|(m, _)| m.version)
}

#[test]
fn a_listed_release_by_the_recorded_author_countersigned_is_accepted() {
    let r = release("1.0.0", AUTHOR, AUTHOR);
    assert_eq!(
        check(&r, &list(AUTHOR, &[&r], &["1.0.0"], &[], AUTHORITY)),
        Ok("1.0.0".into())
    );
}

#[test]
fn no_pinned_authority_key_refuses_every_registry_offer() {
    let r = release("1.0.0", AUTHOR, AUTHOR);
    let l = list(AUTHOR, &[&r], &["1.0.0"], &[], AUTHORITY);
    let offer = RegistryOffer {
        manifest_bytes: &r.manifest,
        author_signature: &r.author_signature,
        countersignature: &r.countersignature,
        list: &l,
    };
    assert_eq!(
        verify_registry_offer(None, &offer, &[]).map(|(m, _)| m.version),
        Err(AppsRefusal::Unavailable)
    );
    assert_eq!(pinned_key(UNSET), None);
    assert_eq!(pinned_key(" UNSET\n"), None);
    assert_eq!(pinned_key("ab12\n"), Some("ab12"));
}

#[test]
fn a_list_not_signed_by_the_authority_is_refused() {
    let r = release("1.0.0", AUTHOR, AUTHOR);
    assert_eq!(
        check(&r, &list(AUTHOR, &[&r], &["1.0.0"], &[], IMPOSTOR)),
        Err(AppsRefusal::BadSignature)
    );
}

#[test]
fn a_release_without_the_authority_countersignature_is_refused() {
    let mut r = release("1.0.0", AUTHOR, AUTHOR);
    let l = list(AUTHOR, &[&r], &["1.0.0"], &[], AUTHORITY);
    r.countersignature =
        AppSigningKey::from_seed(&[IMPOSTOR; 32]).sign_list(b"not a countersignature");
    assert_eq!(check(&r, &l), Err(AppsRefusal::BadSignature));
}

#[test]
fn a_release_by_an_author_the_list_does_not_record_for_the_app_is_refused() {
    let r = release("1.0.0", IMPOSTOR, IMPOSTOR);
    assert_eq!(
        check(&r, &list(AUTHOR, &[&r], &["1.0.0"], &[], AUTHORITY)),
        Err(AppsRefusal::BadSignature)
    );
    assert_eq!(
        check(&r, &list(IMPOSTOR, &[&r], &["1.0.0"], &[], AUTHORITY)),
        Ok("1.0.0".into())
    );
}

#[test]
fn a_release_naming_the_recorded_author_but_signed_by_another_is_refused() {
    let r = release("1.0.0", AUTHOR, IMPOSTOR);
    assert_eq!(
        check(&r, &list(AUTHOR, &[&r], &["1.0.0"], &[], AUTHORITY)),
        Err(AppsRefusal::BadSignature)
    );
}

#[test]
fn a_release_the_list_does_not_name_or_has_yanked_is_unavailable() {
    let one = release("1.0.0", AUTHOR, AUTHOR);
    let two = release("1.1.0", AUTHOR, AUTHOR);
    assert_eq!(
        check(&two, &list(AUTHOR, &[&one], &["1.0.0"], &[], AUTHORITY)),
        Err(AppsRefusal::Unavailable)
    );
    let both = list(
        AUTHOR,
        &[&one, &two],
        &["1.0.0", "1.1.0"],
        &["1.1.0"],
        AUTHORITY,
    );
    assert_eq!(check(&two, &both), Err(AppsRefusal::Unavailable));
    assert_eq!(check(&one, &both), Ok("1.0.0".into()));
}

/// The fingerprint the key's generating run printed (registry-authority-key.yml, run 46893067033).
const PINNED_FINGERPRINT: &str = "1576 2b18 d6bb b0aa";

#[test]
fn the_pinned_key_is_the_registry_authoritys() {
    let pinned = registry_authority_key().expect("registry-authority.pub is pinned");
    assert_eq!(fingerprint(pinned).unwrap(), PINNED_FINGERPRINT);
}

#[test]
fn a_release_countersigned_by_another_key_is_refused_under_the_pinned_key() {
    let r = release("1.0.0", AUTHOR, AUTHOR);
    let l = list(AUTHOR, &[&r], &["1.0.0"], &[], AUTHORITY);
    let offer = RegistryOffer {
        manifest_bytes: &r.manifest,
        author_signature: &r.author_signature,
        countersignature: &r.countersignature,
        list: &l,
    };
    let under = |key: Option<&str>| verify_registry_offer(key, &offer, &[]).map(|(m, _)| m.version);
    assert_eq!(
        under(Some(&publisher(AUTHORITY).public_key_hex())),
        Ok("1.0.0".into())
    );
    assert_eq!(
        under(registry_authority_key()),
        Err(AppsRefusal::BadSignature)
    );
}
