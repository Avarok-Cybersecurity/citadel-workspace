//! A grant has one spelling, and a manifest asks for exactly the grants it lists.

use citadel_workspace_types::app_grant::{AppGrant, GrantFault, GrantKind};
use citadel_workspace_types::app_needs::{grants_of_entry, needs_of, AppNeeds};
use citadel_workspace_types::apps::Capability;
use citadel_workspace_types::apps_manifest::AppManifest;
use std::collections::BTreeSet;
use std::path::Path;

fn grant(text: &str) -> AppGrant {
    AppGrant::parse(text).unwrap_or_else(|why| panic!("{text}: {why}"))
}

fn needs(app: &str) -> AppNeeds {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../apps/first-party")
        .join(app)
        .join("manifest.json");
    let manifest = AppManifest::from_bytes(&std::fs::read(path).unwrap()).unwrap();
    needs_of(&manifest).unwrap()
}

#[test]
fn every_form_reads_and_names_what_it_says() {
    use Capability::*;
    let cases = [
        (
            "app:net.avarok.calendar",
            GrantKind::App("net.avarok.calendar"),
        ),
        ("nodes.read", GrantKind::Permission(NodesRead)),
        ("net.host", GrantKind::Permission(NetHost)),
        (
            "net.host:api.github.com:443",
            GrantKind::Parameter(NetHost, "api.github.com:443"),
        ),
        (
            "net.server:10.0.0.1:8080",
            GrantKind::Parameter(NetServer, "10.0.0.1:8080"),
        ),
        (
            "citadel.session:synchronized.work",
            GrantKind::Parameter(CitadelSession, "synchronized.work"),
        ),
        (
            "ihttp.call:com.acme.kanban",
            GrantKind::Parameter(IhttpCall, "com.acme.kanban"),
        ),
    ];
    for (text, kind) in cases {
        assert_eq!(grant(text).kind(), Some(kind), "{text}");
    }
    assert_eq!(
        grant("net.host:A.example:443"),
        grant("net.host:a.example:443")
    );
    assert_eq!(
        grant("net.host:a.example:443").family(),
        Some(grant("net.host"))
    );
    assert_eq!(grant("net.host").family(), None);
    assert_eq!(grant("app:com.acme.kanban").family(), None);
}

/// Each of these would be a second spelling of some grant, or of nothing.
#[test]
fn nothing_else_reads() {
    use Capability::*;
    let host = |text: &str| (text.to_string(), GrantFault::Parameter(NetHost));
    let mut cases = vec![
        (String::new(), GrantFault::Form),
        ("a".repeat(281), GrantFault::Form),
        ("nodes read".into(), GrantFault::Form),
        ("nodes.read\n".into(), GrantFault::Form),
        ("net.host:bücher.example:443".into(), GrantFault::Form),
        ("app:".into(), GrantFault::AppId),
        ("app:calendar".into(), GrantFault::AppId),
        ("nodes.read:x".into(), GrantFault::TakesNone(NodesRead)),
        (
            "citadel.session:".into(),
            GrantFault::Parameter(CitadelSession),
        ),
        ("ihttp.call:kanban".into(), GrantFault::Parameter(IhttpCall)),
    ];
    cases.extend(
        [
            "net.host:",
            "net.host:a.example",
            "net.host:a.example.:443",
            "net.host:a.example:0443",
            "net.host:a.example:0",
            "net.host:010.0.0.1:443",
            "net.host:a.example:443/x",
        ]
        .map(host),
    );
    for (text, why) in cases {
        assert_eq!(AppGrant::parse(&text), Err(why), "{text:?}");
    }
    let wire: Result<AppGrant, _> = serde_json::from_str("\"net.host:a.example\"");
    assert!(wire.is_err(), "the wire takes no other form either");
}

#[test]
fn a_permission_this_version_lacks_reads_and_names_nothing() {
    let newer = grant("camera.read:front");
    assert_eq!(
        (newer.kind(), newer.family(), newer.category()),
        (None, None, None)
    );
}

#[test]
fn a_host_without_a_port_is_a_grant_for_each_port_it_is_reached_on() {
    let ports = |listed: &str| grants_of_entry(Capability::NetHost, listed).unwrap();
    let reached = citadel_app_net_policy::AllowedHost::parse("a.example").unwrap();
    for named in ports("a.example") {
        let port = named.as_str().rsplit(':').next().unwrap().parse().unwrap();
        assert!(reached.admits("a.example", port), "{named}");
    }
    let named = ports("a.example").len();
    let admitted = (1..=u16::MAX).filter(|p| reached.admits("a.example", *p));
    assert_eq!(named, admitted.count(), "no port it reaches goes unnamed");
    assert_eq!(ports("a.example:8080"), [grant("net.host:a.example:8080")]);
}

#[test]
fn citadels_own_apps_ask_for_what_their_manifests_list() {
    let set = |texts: &[&str]| texts.iter().map(|t| grant(t)).collect::<BTreeSet<_>>();
    let basics = ["canvas", "ui", "events", "navigate", "log"];
    let required = |more: &[&str]| set(&[&basics[..], more].concat());

    let pool = needs("compute-pool");
    assert_eq!(
        pool.required,
        required(&[
            "app:net.avarok.compute-pool",
            "storage.user",
            "storage.scope",
            "ihttp.p2p.serve",
            "ihttp.p2p.call",
            "group.topic.subscribe",
            "group.topic.publish",
        ])
    );
    let own = set(&["ihttp.serve", "ihttp.call:net.avarok.compute-pool"]);
    assert_eq!(pool.optional, own);

    let work = needs("synchronized-work");
    assert!(work
        .required
        .contains(&grant("citadel.session:synchronized.work")));
    assert!(work
        .optional
        .contains(&grant("net.host:synchronized.work:443")));
    assert!(
        !work.all().any(|g| g.as_str() == "net.host"),
        "never the family"
    );
}
