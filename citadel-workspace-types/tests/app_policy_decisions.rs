//! The one rule: the closest layer that says anything decides, exact before family, `Block` on a
//! tie, and a layer's default ends the walk.

use citadel_workspace_types::app_grant::AppGrant;
use citadel_workspace_types::app_needs::AppNeeds;
use citadel_workspace_types::app_policy::*;
use citadel_workspace_types::app_policy_decide::{by_default, RulesFor};
use citadel_workspace_types::apps::Capability;
use std::collections::BTreeMap;
use PolicyEffect::*;
use PolicyMode::*;

fn grant(text: &str) -> AppGrant {
    AppGrant::parse(text).unwrap()
}

fn entry(effect: PolicyEffect, grants: &[&str]) -> PolicyEntry {
    PolicyEntry {
        id: format!("{effect:?}{grants:?}"),
        selector: PolicySelector::Grants,
        effect,
        grants: grants.iter().map(|g| grant(g)).collect(),
        like: None,
        standing: false,
        by: "boss".into(),
        at_ms: 1,
    }
}

fn layer(default: Option<PolicyMode>, entries: &[(PolicyEffect, &[&str])]) -> PolicyLayer {
    let entries = entries.iter().map(|(e, g)| entry(*e, g)).collect();
    PolicyLayer { default, entries }
}

fn policy(everyone: PolicyLayer, role: PolicyLayer, member: PolicyLayer) -> AppPolicy {
    AppPolicy {
        revision: 1,
        table_version: 1,
        setup: PolicySetup {
            by: "boss".into(),
            at_ms: 1,
            choice: SetupChoice::MostApps,
            request_id: "r".into(),
        },
        everyone,
        roles: BTreeMap::from([("guest".to_string(), role)]),
        members: BTreeMap::from([("alice".to_string(), member)]),
    }
}

fn alice(policy: &AppPolicy, text: &str) -> PolicyEffect {
    RulesFor::person(policy, "alice", Some("guest")).decide(&grant(text))
}

const HOST: &str = "net.host:a.example:443";

/// Every way three layers can each allow, block or say nothing about a grant or its family.
#[test]
fn the_closest_layer_that_speaks_decides() {
    let says: [Option<(PolicyEffect, &str)>; 5] = [
        None,
        Some((Allow, HOST)),
        Some((Block, HOST)),
        Some((Allow, "net.host")),
        Some((Block, "net.host")),
    ];
    let made = |default, say: &Option<(PolicyEffect, &str)>| match say {
        None => layer(default, &[]),
        Some((effect, text)) => layer(default, &[(*effect, &[text])]),
    };
    for everyone in &says {
        for role in &says {
            for member in &says {
                let p = policy(
                    made(Some(Everyday), everyone),
                    made(None, role),
                    made(None, member),
                );
                let expected = [member, role, everyone].into_iter().flatten().next();
                let expected = expected.map_or(Block, |(effect, _)| *effect);
                assert_eq!(
                    alice(&p, HOST),
                    expected,
                    "{member:?} {role:?} {everyone:?}"
                );
            }
        }
    }
}

#[test]
fn one_parameter_beats_its_family_in_the_same_layer_both_ways() {
    for (family, exact) in [(Allow, Block), (Block, Allow)] {
        let everyone = layer(Some(Everyday), &[(family, &["net.host"]), (exact, &[HOST])]);
        let p = policy(everyone, PolicyLayer::default(), PolicyLayer::default());
        assert_eq!(alice(&p, HOST), exact);
        assert_eq!(alice(&p, "net.host:b.example:443"), family);
    }
}

fn permutations(items: &[PolicyEntry]) -> Vec<Vec<PolicyEntry>> {
    if items.is_empty() {
        return vec![Vec::new()];
    }
    let mut all = Vec::new();
    for at in 0..items.len() {
        let mut rest = items.to_vec();
        let first = rest.remove(at);
        for mut tail in permutations(&rest) {
            tail.insert(0, first.clone());
            all.push(tail);
        }
    }
    all
}

#[test]
fn no_order_of_entries_changes_a_decision_and_block_wins_a_tie() {
    let entries = [
        entry(Allow, &["net.host", "chat.read", "app:com.acme.kanban"]),
        entry(Block, &[HOST, "chat.read"]),
        entry(Allow, &[HOST, "clipboard.read"]),
        entry(Block, &["app:com.evil.one"]),
        entry(Allow, &["chat.read", "app:com.evil.one"]),
    ];
    let asked = [
        "net.host:b.example:443",
        HOST,
        "chat.read",
        "clipboard.read",
        "app:com.evil.one",
    ];
    for order in permutations(&entries) {
        let everyone = PolicyLayer {
            default: Some(Locked),
            entries: order,
        };
        let p = policy(everyone, PolicyLayer::default(), PolicyLayer::default());
        let decided = asked.map(|text| alice(&p, text));
        assert_eq!(decided, [Allow, Block, Block, Allow, Block]);
    }
}

#[test]
fn a_default_ends_the_walk() {
    let open = || layer(Some(Everyday), &[(Allow, &["net.host"])]);
    let p = policy(open(), layer(Some(Locked), &[]), PolicyLayer::default());
    assert_eq!(
        alice(&p, HOST),
        Block,
        "a locked role hears nothing from everyone's rules"
    );
    assert_eq!(alice(&p, "app:com.acme.kanban"), Block);
    assert_eq!(
        alice(&p, "storage.user"),
        Allow,
        "the lock is the app's identity"
    );
    let other = RulesFor::person(&p, "bob", Some("member"));
    assert_eq!(
        other.decide(&grant(HOST)),
        Allow,
        "and it is that role's alone"
    );
    let none = policy(
        PolicyLayer::default(),
        PolicyLayer::default(),
        PolicyLayer::default(),
    );
    assert_eq!(alice(&none, "canvas"), Block, "nobody says: blocked");
}

#[test]
fn the_defaults_follow_the_grant_table() {
    for cap in Capability::ALL {
        let named = AppGrant::permission(*cap);
        assert_eq!(
            by_default(Everyday, &named) == Allow,
            cap.everyday(),
            "{named}"
        );
    }
    for mode in [Everyday, Locked] {
        assert_eq!(
            by_default(mode, &grant("camera.read")),
            Block,
            "one nobody knows"
        );
        assert_eq!(by_default(mode, &grant("ihttp.p2p.serve")), Block);
    }
}

#[test]
fn an_app_runs_only_with_all_it_requires() {
    let needs = AppNeeds {
        app_id: "com.acme.kanban".into(),
        required: ["app:com.acme.kanban", "nodes.read"].map(grant).into(),
        optional: [grant(HOST)].into(),
    };
    let with = |entries: &[(PolicyEffect, &[&str])]| {
        let p = policy(
            layer(Some(Everyday), entries),
            PolicyLayer::default(),
            PolicyLayer::default(),
        );
        RulesFor::person(&p, "alice", None).may_use(&needs)
    };
    assert!(with(&[]), "what it can do without stops nothing");
    assert!(!with(&[(Block, &["app:com.acme.kanban"])]));
    assert!(!with(&[(Block, &["nodes.read"])]));
}
