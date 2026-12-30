//! What a preview says a change does, counted over people and installs.

use super::effects::*;
use super::test_policy::{grant, grants};
use citadel_workspace_types::app_needs::AppNeeds;
use citadel_workspace_types::app_policy::PolicyEffect::{Allow, Block};
use citadel_workspace_types::app_policy::*;
use citadel_workspace_types::app_policy_answers::AppEffectKind::{self, *};
use citadel_workspace_types::app_policy_answers::KnownApp;
use std::collections::BTreeMap;

fn entry(effect: PolicyEffect, texts: &[&str]) -> PolicyEntry {
    PolicyEntry {
        id: format!("{texts:?}"),
        selector: PolicySelector::Grants,
        effect,
        grants: grants(texts),
        like: None,
        standing: false,
        by: "boss".into(),
        at_ms: 1,
    }
}

fn policy(mode: PolicyMode, entries: Vec<PolicyEntry>, alice: Vec<PolicyEntry>) -> AppPolicy {
    let own = PolicyLayer {
        default: None,
        entries: alice,
    };
    AppPolicy {
        revision: 1,
        table_version: 1,
        setup: PolicySetup {
            by: "boss".into(),
            at_ms: 1,
            choice: SetupChoice::MostApps,
            request_id: "r".into(),
        },
        everyone: PolicyLayer {
            default: Some(mode),
            entries,
        },
        roles: BTreeMap::new(),
        members: BTreeMap::from([("alice".to_string(), own)]),
    }
}

const HOST: &str = "net.host:a.example:443";

/// The app, installed for alice and bob and not carol, or only known.
fn app(installed: bool) -> SeenApp {
    let needs = AppNeeds {
        app_id: "com.a.app".into(),
        required: grants(&["app:com.a.app", "nodes.read"]),
        optional: grants(&[HOST]),
    };
    let all: std::collections::BTreeSet<_> = needs.all().cloned().collect();
    let install = SeenInstall {
        needs: needs.clone(),
        granted: all.clone(),
        installer_may: all,
        reaches: ["alice", "bob"].map(String::from).into(),
    };
    SeenApp {
        app: KnownApp {
            name: "App".into(),
            installed,
            first_party: false,
            needs,
        },
        installs: installed.then_some(install).into_iter().collect(),
    }
}

/// The effects as (kind, grants, people, whether alice, who asks, is one).
type Told = Vec<(AppEffectKind, Vec<String>, u32, bool)>;

fn told(before: Option<&AppPolicy>, after: &AppPolicy, installed: bool) -> Told {
    let people = ["alice", "bob", "carol"].map(|who| Person {
        username: who.into(),
        role: Some("member".into()),
    });
    let effects = effects(before, after, &[app(installed)], &people, "alice");
    let named = |e: &citadel_workspace_types::app_policy_answers::AppEffect| {
        e.grants.iter().map(ToString::to_string).collect()
    };
    let told = effects.iter();
    told.map(|e| (e.kind, named(e), e.people, e.includes_me))
        .collect()
}

#[test]
fn a_setup_is_told_against_what_runs_now() {
    let same = policy(PolicyMode::Everyday, vec![entry(Allow, &[HOST])], vec![]);
    assert_eq!(told(None, &same, true), []);
    let everyday = policy(PolicyMode::Everyday, vec![], vec![]);
    assert_eq!(
        told(None, &everyday, true),
        [(Less, vec![HOST.into()], 2, true)]
    );
    let locked = policy(PolicyMode::Locked, vec![], vec![]);
    let missing = vec!["app:com.a.app".to_string(), "nodes.read".into()];
    assert_eq!(told(None, &locked, true), [(Stops, missing, 2, true)]);
    assert_eq!(told(None, &locked, false), [], "nobody ran it");
}

#[test]
fn an_edit_is_told_against_the_rules_before_it() {
    let before = policy(PolicyMode::Everyday, vec![], vec![]);
    let banned = policy(
        PolicyMode::Everyday,
        vec![],
        vec![entry(Block, &["app:com.a.app"])],
    );
    let named = vec!["app:com.a.app".to_string()];
    assert_eq!(
        told(Some(&before), &banned, true),
        [(Stops, named.clone(), 1, true)]
    );
    assert_eq!(
        told(Some(&banned), &before, true),
        [(Starts, named.clone(), 1, true)]
    );
    assert_eq!(
        told(Some(&banned), &before, false),
        [(Starts, named, 1, true)],
        "who could"
    );
    let wider = policy(PolicyMode::Everyday, vec![entry(Allow, &[HOST])], vec![]);
    assert_eq!(
        told(Some(&before), &wider, true),
        [(More, vec![grant(HOST).to_string()], 2, true)]
    );
}
