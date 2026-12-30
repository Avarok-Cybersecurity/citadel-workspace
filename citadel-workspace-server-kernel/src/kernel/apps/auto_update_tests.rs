//! What the server takes by itself and what it offers, decided on real manifests, and on the
//! App Registry's list as it answered on 2026-12-29 (`test_registry_list.json`, its exact bytes).

use super::auto_update::{plan, Plan, UpdateSettings};
use super::install::grant_details;
use super::registry_authority::registry_authority_key;
use super::test_manifests::{manifest, publisher, wasm, Spec};
use citadel_workspace_types::app_updates::{OfferReason, UpdateMode};
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::{AppInstall, InstallState, ListingSource};
use citadel_workspace_types::apps_manifest::AppManifest;
use citadel_workspace_types::apps_registry::{accept_list, RegistryList, Yank};
use serde_json::json;
use std::collections::BTreeSet;

fn read(spec: &Spec, signer: u8) -> AppManifest {
    AppManifest::from_bytes(&manifest(spec, &publisher(signer), &wasm(1, 4096))).expect("reads")
}

fn install_of(running: &AppManifest, granted: &[Capability]) -> AppInstall {
    let granted: BTreeSet<Capability> = granted.iter().copied().collect();
    AppInstall {
        id: "i".into(),
        app_id: running.id.clone(),
        version: running.version.clone(),
        manifest_sha256: String::new(),
        artifact_sha256: String::new(),
        pinned_publisher_key: running.publisher.mldsa65_public_key.clone(),
        scope: InstallScope::Workspace,
        details: grant_details(running, &granted),
        granted,
        installed_by: "boss".into(),
        installed_at_ms: 0,
        state: InstallState::Active,
        previous: None,
        injected_header_into: vec![],
        source: ListingSource::FirstParty,
    }
}

const GRANTED: &[Capability] = &[Capability::Canvas, Capability::NodesRead];

/// The plan for an untouched install of 1.2.3 offered `newer`.
fn plan_for(newer: &AppManifest) -> Plan {
    let running = read(&Spec::new("1.2.3"), 1);
    let install = install_of(&running, GRANTED);
    let settings = UpdateSettings::untouched();
    plan(&install, Some(&running), newer, &settings, None)
}

fn why(plan: Plan) -> OfferReason {
    match plan {
        Plan::Offer { why, .. } => why,
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_patch_is_taken_and_a_minor_or_major_version_is_offered() {
    assert_eq!(plan_for(&read(&Spec::new("1.2.4"), 1)), Plan::Take);
    assert_eq!(
        why(plan_for(&read(&Spec::new("1.3.0"), 1))),
        OfferReason::Minor
    );
    assert_eq!(
        why(plan_for(&read(&Spec::new("2.2.3"), 1))),
        OfferReason::Major
    );
    for not_newer in ["1.2.3", "1.2.2", "0.9.9"] {
        assert_eq!(plan_for(&read(&Spec::new(not_newer), 1)), Plan::Nothing);
    }
}

#[test]
fn a_patch_from_another_signer_or_asking_for_more_is_offered() {
    let other = read(&Spec::new("1.2.4"), 2);
    assert_eq!(why(plan_for(&other)), OfferReason::OtherSigner);

    let mut optional = Spec::new("1.2.4");
    let shares = json!({ "cap": "storage.scope", "why": "Shares", "optional": true });
    optional.capabilities.as_array_mut().unwrap().push(shares);
    // Nothing the install was granted grows, but someone may have rules about the permission.
    let mut required = Spec::new("1.2.4");
    required.capabilities[2]["optional"] = json!(false);
    for (spec, new) in [(optional, "storage.scope"), (required, "storage.user")] {
        let Plan::Offer { why, adds } = plan_for(&read(&spec, 1)) else {
            panic!("taken: {}", spec.capabilities)
        };
        assert_eq!(why, OfferReason::AsksForMore);
        let adds: Vec<String> = adds.iter().map(ToString::to_string).collect();
        assert_eq!(adds, [new], "says what is new");
    }
}

/// With `storage.user` granted, one the app now cannot do without is one it already has; the
/// people it was refused to would lose the app, so it is still offered.
#[test]
fn a_granted_permission_made_necessary_is_offered() {
    let running = read(&Spec::new("1.2.3"), 1);
    let all = [GRANTED, &[Capability::StorageUser]].concat();
    let mut spec = Spec::new("1.2.4");
    spec.capabilities[2]["optional"] = json!(false);
    let install = install_of(&running, &all);
    let settings = UpdateSettings::untouched();
    let plan = plan(&install, Some(&running), &read(&spec, 1), &settings, None);
    assert_eq!(why(plan), OfferReason::AsksForMore);
}

#[test]
fn what_people_said_about_the_install_is_kept_to() {
    let running = read(&Spec::new("1.2.3"), 1);
    let mut install = install_of(&running, GRANTED);
    let mut settings = UpdateSettings::untouched();
    settings.went_back_from = Some("1.2.4".into());
    let plan_at = |install: &AppInstall, settings: &UpdateSettings, version| {
        let newer = read(&Spec::new(version), 1);
        plan(install, Some(&running), &newer, settings, None)
    };
    assert_eq!(
        why(plan_at(&install, &settings, "1.2.4")),
        OfferReason::WentBack
    );
    assert_eq!(plan_at(&install, &settings, "1.2.5"), Plan::Take);
    settings.mode = UpdateMode::AskFirst;
    assert_eq!(
        why(plan_at(&install, &settings, "1.2.5")),
        OfferReason::AskFirst
    );
    install.state = InstallState::Suspended {
        reason: "held".into(),
    };
    assert_eq!(plan_at(&install, &settings, "1.2.5"), Plan::Nothing);
}

#[test]
fn without_the_running_release_to_compare_with_nothing_is_taken() {
    let running = read(&Spec::new("1.2.3"), 1);
    let install = install_of(&running, GRANTED);
    let newer = read(&Spec::new("1.2.4"), 1);
    let plan = plan(&install, None, &newer, &UpdateSettings::untouched(), None);
    assert_eq!(why(plan), OfferReason::AsksForMore);
}

#[test]
fn each_person_is_told_of_a_version_once() {
    let mut settings = UpdateSettings::untouched();
    let tell =
        |s: &UpdateSettings, why, version, who| s.offer(version, why, BTreeSet::new(), who).tell;
    assert!(tell(&settings, OfferReason::Minor, "1.3.0", "ann"));
    settings.tell("1.3.0", "ann");
    assert!(!tell(&settings, OfferReason::Minor, "1.3.0", "ann"));
    assert!(tell(&settings, OfferReason::Minor, "1.3.0", "ben"));
    assert!(tell(&settings, OfferReason::Minor, "1.4.0", "ann"));
    settings.tell("1.4.0", "ben");
    assert!(tell(&settings, OfferReason::Minor, "1.4.0", "ann"));
    assert!(!tell(&settings, OfferReason::WentBack, "1.5.0", "ann"));
}

/// The list as the App Registry answered it, verified under the pinned key.
fn registry_list() -> RegistryList {
    let answer = include_str!("test_registry_list.json");
    let signed = serde_json::from_str(answer).expect("a signed list");
    let key = registry_authority_key().expect("pinned");
    accept_list(key, &signed, None).expect("the authority's list")
}

#[test]
fn a_version_the_registry_withdrew_is_neither_taken_nor_offered() {
    const APP: &str = "work.synchronized.app";
    let mut list = registry_list();
    assert_eq!(list.list_version, 4);
    let spec = |version| {
        let mut spec = Spec::new(version);
        spec.id = APP;
        spec
    };
    let running = read(&spec("0.2.0"), 1);
    let install = install_of(&running, GRANTED);
    let newer = read(&spec("0.2.1"), 1);
    let plan_with = |list: Option<&RegistryList>| {
        let settings = UpdateSettings::untouched();
        plan(&install, Some(&running), &newer, &settings, list)
    };
    assert_eq!(plan_with(Some(&list)), Plan::Take);
    assert_eq!(plan_with(None), Plan::Take, "no answer changes nothing");
    let app = list.apps.iter_mut().find(|app| app.id == APP).unwrap();
    let (version, reason) = ("0.2.1".to_string(), "loses drawings".to_string());
    app.yanked.push(Yank { version, reason });
    assert_eq!(plan_with(Some(&list)), Plan::Nothing);
}
