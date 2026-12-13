use super::rules::*;
use citadel_workspace_types::external_apps::{
    ExternalAppDraft, ExternalAppKind, ExternalAppStatus,
};
use citadel_workspace_types::external_apps::{ExternalAppRegistration, ExternalGrant};
use citadel_workspace_types::external_apps_protocol::GrantOfferState;
use citadel_workspace_types::structs::Permission;
use std::collections::BTreeSet;
use ExternalGrant::*;

fn app(max: &[ExternalGrant], refresh: bool) -> ExternalAppRegistration {
    ExternalAppRegistration {
        client_id: "cwa_aaaaaaaaaaaaaaaaaaaaaa".into(),
        draft: ExternalAppDraft {
            name: "A".into(),
            description: String::new(),
            homepage: "https://a.example".into(),
            icon_webp_base64: None,
            allowed_origins: vec!["https://a.example".into()],
            redirect_uris: vec![],
            max_grants: max.iter().copied().collect(),
            kind: ExternalAppKind::Public,
            refresh_allowed: refresh,
        },
        status: ExternalAppStatus::Active,
        created_by: "admin".into(),
        created_at_s: 1,
        updated_by: "admin".into(),
        updated_at_s: 1,
    }
}

fn member(held: &[Permission]) -> MemberFacts {
    MemberFacts {
        live: true,
        held: held.iter().copied().collect(),
        has_identity_binding: false,
    }
}

fn set(grants: &[ExternalGrant]) -> BTreeSet<ExternalGrant> {
    grants.iter().copied().collect()
}

const ALL_MAX: &[ExternalGrant] = &[
    Profile,
    ProfilePicture,
    Workspace,
    Renew,
    Identity,
    MembersRead,
    TreeRead,
];

#[test]
fn a_full_member_gets_what_they_consented_to_within_the_cap() {
    let m = member(&[
        Permission::UseExternalApps,
        Permission::ViewMembers,
        Permission::ViewContent,
    ]);
    let got = effective_grants(
        &set(&[Profile, MembersRead, TreeRead]),
        Some(&app(ALL_MAX, true)),
        &m,
    );
    assert_eq!(got, set(&[Profile, MembersRead, TreeRead]));
}

#[test]
fn an_over_cap_grant_is_never_effective() {
    let m = member(&[Permission::UseExternalApps, Permission::ViewMembers]);
    let got = effective_grants(
        &set(&[Profile, MembersRead]),
        Some(&app(&[Profile], true)),
        &m,
    );
    assert_eq!(got, set(&[Profile]));
}

#[test]
fn a_demoted_member_loses_the_grants_their_role_no_longer_covers() {
    let consented = set(&[Profile, MembersRead]);
    let before = member(&[Permission::UseExternalApps, Permission::ViewMembers]);
    let after = member(&[Permission::UseExternalApps]);
    assert_eq!(
        effective_grants(&consented, Some(&app(ALL_MAX, true)), &before),
        consented
    );
    assert_eq!(
        effective_grants(&consented, Some(&app(ALL_MAX, true)), &after),
        set(&[Profile])
    );
}

#[test]
fn losing_use_external_apps_removed_or_banned_or_a_disabled_app_cuts_everything() {
    let consented = set(&[Profile]);
    assert!(effective_grants(&consented, Some(&app(ALL_MAX, true)), &member(&[])).is_empty());
    let mut gone = member(&[Permission::UseExternalApps]);
    gone.live = false;
    assert!(effective_grants(&consented, Some(&app(ALL_MAX, true)), &gone).is_empty());
    let mut disabled = app(ALL_MAX, true);
    disabled.status = ExternalAppStatus::Disabled {
        by: "a".into(),
        at_s: 2,
        reason: "x".into(),
    };
    assert!(effective_grants(
        &consented,
        Some(&disabled),
        &member(&[Permission::UseExternalApps])
    )
    .is_empty());
    assert!(effective_grants(&consented, None, &member(&[Permission::UseExternalApps])).is_empty());
}

#[test]
fn renew_needs_the_apps_refresh_switch_and_identity_needs_a_binding() {
    let m = member(&[Permission::UseExternalApps]);
    assert!(effective_grants(&set(&[Renew]), Some(&app(ALL_MAX, false)), &m).is_empty());
    assert_eq!(
        effective_grants(&set(&[Renew]), Some(&app(ALL_MAX, true)), &m),
        set(&[Renew])
    );
    assert!(effective_grants(&set(&[Identity]), Some(&app(ALL_MAX, true)), &m).is_empty());
    let mut bound = m.clone();
    bound.has_identity_binding = true;
    assert_eq!(
        effective_grants(&set(&[Identity]), Some(&app(ALL_MAX, true)), &bound),
        set(&[Identity])
    );
}

#[test]
fn a_role_upgrade_never_widens_what_was_consented() {
    let m = member(&[
        Permission::UseExternalApps,
        Permission::ViewMembers,
        Permission::ViewContent,
    ]);
    let got = effective_grants(&set(&[Profile]), Some(&app(ALL_MAX, true)), &m);
    assert_eq!(got, set(&[Profile]));
}

#[test]
fn offers_mark_the_cap_before_what_is_held() {
    let m = member(&[Permission::UseExternalApps]);
    let shown = offers(
        &set(&[Profile, MembersRead, TreeRead]),
        &app(&[Profile, MembersRead], true),
        &m,
    );
    let states: Vec<_> = shown.iter().map(|o| (o.grant, o.state)).collect();
    assert_eq!(
        states,
        vec![
            (Profile, GrantOfferState::Available),
            (MembersRead, GrantOfferState::NotHeld),
            (TreeRead, GrantOfferState::NotAllowed),
        ]
    );
}

#[test]
fn consent_grants_only_the_chosen_and_asked_and_effective() {
    let m = member(&[Permission::UseExternalApps]);
    let a = app(ALL_MAX, true);
    // Chose something it never asked for: dropped. Chose a not-held one: dropped.
    let got = granted_at_consent(
        &set(&[Profile, Workspace, MembersRead]),
        &set(&[Profile, MembersRead]),
        &a,
        &m,
    );
    assert_eq!(got, set(&[Profile]));
}
