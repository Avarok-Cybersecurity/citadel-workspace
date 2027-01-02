//! The grants each kind of rule writes, and what it may not.

use super::resolve::*;
use super::test_policy::{grant, grants};
use citadel_workspace_types::app_needs::AppNeeds;
use citadel_workspace_types::app_policy::PolicyEffect::{self, Allow, Block};
use citadel_workspace_types::app_policy::PolicyEntry;
use citadel_workspace_types::app_policy_answers::PolicyRefusal;
use citadel_workspace_types::app_policy_protocol::{DraftSelector, EntryDraft};
use citadel_workspace_types::apps::GrantCategory::{self, *};

fn app(id: &str, required: &[&str], optional: &[&str]) -> AppNeeds {
    let mut needs = AppNeeds {
        app_id: id.into(),
        required: grants(&["canvas", "ui", "events", "navigate", "log"]),
        optional: grants(optional),
    };
    needs.required.extend(grants(required));
    needs.required.insert(grant(&format!("app:{id}")));
    needs
}

fn known() -> Vec<AppNeeds> {
    vec![
        app(
            "com.a.pool",
            &["storage.user", "chat.read", "ihttp.p2p.serve"],
            &["ihttp.call:com.a.pool"],
        ),
        app("com.a.reader", &["chat.read"], &[]),
        app("com.b.sync", &["net.host:b.example:443", "nodes.read"], &[]),
    ]
}

fn made(effect: PolicyEffect, selector: DraftSelector) -> Result<PolicyEntry, PolicyRefusal> {
    let maker = Maker {
        by: "boss",
        at_ms: 1,
        revision: 2,
    };
    resolve(&EntryDraft { effect, selector }, &known(), &maker, 0)
}

fn like(id: &str, like: Option<&[GrantCategory]>) -> DraftSelector {
    DraftSelector::App {
        app_id: id.into(),
        listing: None,
        like: like.map(|c| c.iter().copied().collect()),
    }
}

fn pattern(text: &str, standing: bool) -> DraftSelector {
    DraftSelector::Pattern {
        text: text.into(),
        standing,
    }
}

#[test]
fn a_rule_about_an_app() {
    let of = |effect, selector| made(effect, selector).unwrap().grants;
    assert_eq!(
        of(Block, like("com.a.pool", None)),
        grants(&["app:com.a.pool"])
    );
    let ban = of(Block, like("com.a.pool", Some(&[])));
    assert_eq!(
        ban,
        grants(&["app:com.a.pool", "ihttp.p2p.serve"]),
        "what is off by default"
    );
    let wider = of(Block, like("com.a.pool", Some(&[PeopleAndChat])));
    assert_eq!(
        wider,
        grants(&["app:com.a.pool", "ihttp.p2p.serve", "chat.read"])
    );
    let allow = of(Allow, like("com.a.pool", None));
    let all = [
        "app:com.a.pool",
        "ihttp.p2p.serve",
        "chat.read",
        "ihttp.call:com.a.pool",
    ];
    assert_eq!(allow, grants(&all));
    let alike = of(Allow, like("com.a.pool", Some(&[])));
    assert!(
        alike.contains(&grant("app:com.a.reader")),
        "it needs no more"
    );
    assert!(
        !alike.contains(&grant("app:com.b.sync")),
        "it reaches a host this does not"
    );
    let unmet = grants(&["app:org.new.app"]);
    assert_eq!(
        of(Block, like("org.new.app", None)),
        unmet,
        "a ban takes the name alone"
    );
}

#[test]
fn a_pattern_allows_what_is_known_and_never_a_whole_family() {
    let of = |effect, text| made(effect, pattern(text, false)).map(|e| e.grants);
    assert_eq!(
        of(Allow, "net\\.host.*"),
        Ok(grants(&["net.host.private", "net.host:b.example:443"]))
    );
    let blocked = of(Block, "net\\.host.*").unwrap();
    assert!(
        blocked.contains(&grant("net.host")),
        "a ban may take a family"
    );
    assert_eq!(
        of(Allow, "app:com\\.a\\..*"),
        Ok(grants(&["app:com.a.pool", "app:com.a.reader"]))
    );
}

#[test]
fn what_no_rule_may_be() {
    use PolicyRefusal::*;
    let camera = grant("camera.read");
    let cases = [
        (Block, DraftSelector::Category(Basics), BasicsOneByOne),
        (Block, like("com.a.pool", Some(&[Basics])), BasicsOneByOne),
        (
            Allow,
            like("com.a.pool", Some(&[Network])),
            Limit("like".into()),
        ),
        (
            Allow,
            like("org.new.app", None),
            UnknownApp("org.new.app".into()),
        ),
        (
            Block,
            like("org.new.app", Some(&[])),
            UnknownApp("org.new.app".into()),
        ),
        (
            Block,
            like("not an id", None),
            UnknownApp("not an id".into()),
        ),
        (Block, pattern("(", true), BadPattern("(".into())),
        (Block, pattern("nothing", false), MatchesNothing),
        (Block, DraftSelector::Grants([].into()), MatchesNothing),
        (
            Allow,
            DraftSelector::Grants([camera.clone()].into()),
            UnknownGrant(camera),
        ),
    ];
    for (effect, selector, refusal) in cases {
        assert_eq!(made(effect, selector.clone()), Err(refusal), "{selector:?}");
    }
    assert!(
        made(Block, pattern("nothing", true)).is_ok(),
        "a standing one may wait"
    );
}

/// Every site there is: allowed by name or with an app that asks for it, and blocked by any rule.
#[test]
fn the_public_web_is_allowed_by_name_only() {
    let public = || grant("net.host.public");
    let has = |effect, selector| made(effect, selector).unwrap().grants.contains(&public());
    for wide in [
        || pattern("net.*", false),
        || pattern(".*", false),
        || DraftSelector::Category(Network),
    ] {
        assert!(!has(Allow, wide()), "{:?}", wide());
        assert!(has(Block, wide()), "{:?}", wide());
    }
    let named = DraftSelector::Grants([public()].into());
    assert!(has(Allow, named.clone()) && has(Block, named));
}
