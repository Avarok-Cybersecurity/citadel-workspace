use super::registration::*;
use citadel_workspace_types::external_apps::ExternalGrant::*;
use citadel_workspace_types::external_apps::{ExternalAppDraft, ExternalAppKind};
use citadel_workspace_types::structs::Permission;

fn draft() -> ExternalAppDraft {
    ExternalAppDraft {
        name: "Notes".into(),
        description: "Reads your profile".into(),
        homepage: "https://notes.example/".into(),
        icon_webp_base64: None,
        allowed_origins: vec!["https://notes.example".into()],
        redirect_uris: vec!["https://notes.example/callback".into()],
        max_grants: [Profile, Renew].into_iter().collect(),
        kind: ExternalAppKind::Public,
        refresh_allowed: true,
    }
}

#[test]
fn a_plain_draft_is_accepted() {
    check_draft(&draft()).unwrap();
}

#[test]
fn origins_and_redirects_must_be_exact_https() {
    for origin in [
        "http://notes.example",
        "https://*.example",
        "https://notes.example/",
        "https://Notes.example",
        "https://notes.example:443",
    ] {
        let mut d = draft();
        d.allowed_origins = vec![origin.into()];
        assert!(check_draft(&d).is_err(), "{origin} must be refused");
    }
    for uri in [
        "http://notes.example/cb",
        "https://notes.example/cb#x",
        "https://notes.example",
        "https://notes.example/a b",
    ] {
        let mut d = draft();
        d.redirect_uris = vec![uri.into()];
        assert!(check_draft(&d).is_err(), "{uri} must be refused");
    }
}

#[test]
fn an_app_with_nowhere_to_answer_or_nothing_to_ask_is_refused() {
    let mut d = draft();
    d.allowed_origins.clear();
    d.redirect_uris.clear();
    assert!(check_draft(&d).is_err());
    let mut d = draft();
    d.max_grants.clear();
    assert!(check_draft(&d).is_err());
}

#[test]
fn renew_without_refresh_and_a_bad_client_key_are_refused() {
    let mut d = draft();
    d.refresh_allowed = false;
    assert!(check_draft(&d).is_err());
    let mut d = draft();
    d.kind = ExternalAppKind::Confidential {
        ml_dsa65_pk: "AAAA".into(),
    };
    assert!(check_draft(&d).is_err());
}

#[test]
fn repeats_and_lengths_are_bounded() {
    let mut d = draft();
    d.allowed_origins = vec!["https://notes.example".into(); 2];
    assert!(check_draft(&d).is_err());
    let mut d = draft();
    d.name = "x".repeat(MAX_NAME_BYTES + 1);
    assert!(check_draft(&d).is_err());
    let mut d = draft();
    d.name = " Notes".into();
    assert!(check_draft(&d).is_err());
}

#[test]
fn the_shipped_default_app_passes_its_own_rules() {
    check_draft(&crate::kernel::external_apps::seed::default_app_draft().unwrap()).unwrap();
}

#[test]
fn the_permissions_behind_a_cap_are_what_its_grants_need() {
    let behind = permissions_behind(&[Profile, MembersRead, TreeRead].into_iter().collect());
    assert_eq!(behind.len(), 3);
    for p in [
        Permission::UseExternalApps,
        Permission::ViewMembers,
        Permission::ViewContent,
    ] {
        assert!(behind.contains(&p));
    }
}
