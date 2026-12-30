//! The rules each choice starts with, over the manifests of Citadel's own apps.

use super::edit::Edited;
use super::resolve::Maker;
use super::setup::*;
use super::test_policy::{grant, grants, setup_draft, PEER_SERVE};
use citadel_workspace_types::app_needs::{needs_of, AppNeeds};
use citadel_workspace_types::app_policy::SetupChoice::*;
use citadel_workspace_types::app_policy::{PolicyEffect, PolicyMode, SetupChoice};
use citadel_workspace_types::app_policy_answers::PolicyRefusal;
use citadel_workspace_types::app_policy_decide::RulesFor;
use citadel_workspace_types::app_policy_protocol::*;
use citadel_workspace_types::apps_manifest::AppManifest;

const OWN: [&str; 3] = ["calendar", "compute-pool", "synchronized-work"];

fn own_apps() -> Vec<AppNeeds> {
    let read = |app| {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../apps/first-party");
        let bytes = std::fs::read(format!("{root}/{app}/manifest.json")).expect(app);
        needs_of(&AppManifest::from_bytes(&bytes).expect(app)).expect(app)
    };
    OWN.map(read).into()
}

/// The setup `draft` with Citadel's apps recorded, `in_use` of them running with all they ask.
fn set_up_with(draft: &SetupDraft, in_use: bool) -> Result<Edited, PolicyRefusal> {
    let own = own_apps();
    let running = own.iter().filter(|_| in_use).map(|needs| InUse {
        needs: needs.clone(),
        used: needs.all().cloned().collect(),
    });
    let facts = SetupFacts {
        first_party: &own,
        in_use: &running.collect::<Vec<_>>(),
        apps: &own,
    };
    let maker = Maker {
        by: "boss",
        at_ms: 1,
        revision: 1,
    };
    set_up(draft, "r", &facts, &maker)
}

fn running(edited: &Edited) -> Vec<bool> {
    let rules = RulesFor::person(&edited.policy, "alice", None);
    own_apps()
        .iter()
        .map(|needs| rules.may_use(needs))
        .collect()
}

/// Compute Pool needs device-to-device serving, which no choice turns on, kept or not.
#[test]
fn citadels_own_apps_run_but_the_one_that_serves_other_devices() {
    let modes = [
        MostApps,
        ChooseForMe,
        LockedDown,
        Myself(PolicyMode::Everyday),
        Myself(PolicyMode::Locked),
    ];
    for choice in modes {
        for (keep, in_use) in [(false, false), (true, true)] {
            let edited = set_up_with(&setup_draft(choice, keep), in_use).unwrap();
            assert_eq!(
                running(&edited),
                [true, false, true],
                "{choice:?} keep={keep}"
            );
            let entries = &edited.policy.everyone.entries;
            let written = entries.iter().flat_map(|e| &e.grants);
            let serving = written.filter(|g| g.as_str().starts_with(PEER_SERVE));
            assert_eq!(serving.count(), 0);
        }
    }
}

/// Everyday, only the exact places synchronized.work names are opened, never a family.
#[test]
fn everyday_opens_the_exact_places_and_nothing_else() {
    let edited = set_up_with(&setup_draft(MostApps, false), false).unwrap();
    let entries = &edited.policy.everyone.entries;
    let mut written: Vec<_> = entries.iter().flat_map(|e| &e.grants).collect();
    written.sort();
    assert!(written.contains(&&grant("citadel.session:synchronized.work")));
    let exact =
        |g: &&&_| -> bool { citadel_workspace_types::app_grant::AppGrant::family(g).is_some() };
    assert_eq!(
        written.iter().filter(exact).count(),
        written.len(),
        "{written:?}"
    );
}

#[test]
fn an_app_left_out_gets_no_entry_and_a_rule_may_be_added() {
    let mut draft = setup_draft(LockedDown, true);
    draft.leave_out.insert("net.avarok.calendar".into());
    let edited = set_up_with(&draft, true).unwrap();
    assert_eq!(running(&edited), [false, false, true]);

    draft.add.push(EntryDraft {
        effect: PolicyEffect::Allow,
        selector: DraftSelector::Grants(grants(&["app:net.avarok.compute-pool", PEER_SERVE])),
    });
    let edited = set_up_with(&draft, true).unwrap();
    assert_eq!(
        running(&edited),
        [false, false, true],
        "its other needs are still blocked"
    );
    draft.choice = SetupChoice::MostApps;
    let edited = set_up_with(&draft, true).unwrap();
    assert!(running(&edited)[1], "allowed by name, it runs");
    let ids: std::collections::BTreeSet<_> = edited
        .policy
        .everyone
        .entries
        .iter()
        .map(|e| &e.id)
        .collect();
    assert_eq!(
        ids.len(),
        edited.policy.everyone.entries.len(),
        "each entry has its own id"
    );
}
