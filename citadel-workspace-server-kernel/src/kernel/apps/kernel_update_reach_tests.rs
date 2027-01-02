//! An update that names a new server, topic or device route, or may use more memory, asks for consent; one that names
//! those it had, or fewer, is taken.

use super::test_manifests::*;
use super::test_runtime::ask_on;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::{AppInstall, ConsentReason, InstallState};
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use serde_json::{json, Value};

const CAPS: [Capability; 5] = [
    Capability::Canvas,
    Capability::CitadelSession,
    Capability::IhttpServe,
    Capability::IhttpP2pServe,
    Capability::GroupTopicSubscribe,
];

/// The app at `version`, with these lists for its server, device route and topic requests.
fn spec(version: &'static str, servers: Value, routes: Value, topics: Value) -> Spec {
    let mut spec = Spec::new(version);
    spec.capabilities = json!([
        { "cap": "canvas", "why": "Draws", "optional": false },
        { "cap": "citadel.session", "why": "Syncs", "optional": true, "servers": servers },
        { "cap": "ihttp.serve", "why": "Shares", "optional": true, "routes": ["GET /cards", "GET /list", "GET /all"] },
        { "cap": "ihttp.p2p.serve", "why": "Shares", "optional": true, "routes": routes },
        { "cap": "group.topic.subscribe", "why": "Tells", "optional": true, "topics": topics },
    ]);
    spec.limits["session"] = json!({ "max_msg_bytes": 1024, "max_msgs_per_s": 2 });
    spec.limits["p2p"] = json!({ "max_fanout_concurrency": 4, "max_fanout_bytes": 65536, "max_fanout_ms": 5000, "max_response_bytes": 4096 });
    spec.limits["topics"] = json!({ "max_msg_bytes": 1024, "max_msgs_per_s": 2 });
    spec
}

/// How the install of 1.0.0, granted `caps`, stands once `newer` is offered to it; `lost`: the
/// server no longer has the release it runs.
async fn after(newer: &Spec, caps: &[Capability], lost: bool) -> InstallState {
    updated(newer, caps, lost).await.state
}

async fn updated(newer: &Spec, caps: &[Capability], lost: bool) -> AppInstall {
    let (key, module) = (publisher(1), wasm(1, 4096));
    let kernel = workspace_serving(module.clone()).await;
    let older = spec(
        "1.0.0",
        json!(["a.example", "b.example"]),
        json!(["GET /cards", "GET /list"]),
        json!(["pool", "news"]),
    );
    let listing = signed(&older, &key, &module);
    let request = install_request(&older, &key, listing, InstallScope::Workspace, caps, false);
    let answer = ask_on(&kernel, "boss", None, request).await;
    let AppsResponse::Installed { install } = answer else {
        panic!("{answer:?}")
    };
    let request = AppsRequest::Update {
        install_id: install.id,
        listing: signed(newer, &key, &module),
    };
    if lost {
        let backend = &kernel.domain_operations.backend_tx_manager;
        backend
            .delete_app_release(&install.manifest_sha256)
            .await
            .unwrap();
    }
    match ask_on(&kernel, "boss", None, request).await {
        AppsResponse::Updated { install } => install,
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn a_new_server_topic_or_device_route_waits_for_consent() {
    let (server, route, topic) = (json!(["a.example"]), json!(["GET /cards"]), json!(["pool"]));
    let waits = InstallState::NeedsConsent {
        version: "1.1.0".into(),
        reason: ConsentReason::CapabilitiesGrew,
    };
    let of = |servers: &Value, routes: &Value, topics: &Value| {
        spec("1.1.0", servers.clone(), routes.clone(), topics.clone())
    };
    let new_server = of(&json!(["a.example", "c.example"]), &route, &topic);
    let new_route = of(&server, &json!(["GET /cards", "GET /all"]), &topic);
    let new_topic = of(&server, &route, &json!(["pool", "chat"]));
    for newer in [&new_server, &new_route, &new_topic] {
        assert_eq!(
            after(newer, &CAPS, false).await,
            waits,
            "{}",
            newer.capabilities
        );
        let without = after(newer, &[Capability::Canvas], false).await;
        assert_eq!(without, InstallState::Active, "not granted, so not reached");
    }
    let fewer = of(&server, &route, &topic);
    assert_eq!(after(&fewer, &CAPS, false).await, InstallState::Active);
    assert_eq!(
        after(&fewer, &CAPS, true).await,
        waits,
        "nothing to compare with"
    );
}

#[tokio::test]
async fn more_memory_than_every_app_may_have_waits_for_consent() {
    let asking = |pages: u32| {
        let mut newer = spec("1.1.0", json!([]), json!([]), json!([]));
        newer.capabilities = json!([{ "cap": "canvas", "why": "Draws", "optional": false }]);
        newer.limits["memory_pages"] = json!(pages);
        newer
            .limits
            .as_object_mut()
            .unwrap()
            .retain(|k, _| !["session", "p2p", "topics"].contains(&k.as_str()));
        newer
    };
    let waits = InstallState::NeedsConsent {
        version: "1.1.0".into(),
        reason: ConsentReason::CapabilitiesGrew,
    };
    assert_eq!(after(&asking(1025), &CAPS, false).await, waits);
    assert_eq!(
        after(&asking(1024), &CAPS, false).await,
        InstallState::Active
    );
}

/// The public web is never an update's to take: required, the update waits; optional, it is taken
/// without it. An install that has it keeps it.
#[tokio::test]
async fn an_update_that_asks_for_the_public_web_does_not_get_it_by_itself() {
    let asking = |version, optional: bool| {
        let mut newer = spec(version, json!(["a.example"]), json!([]), json!([]));
        newer.capabilities = json!([
            { "cap": "canvas", "why": "Draws", "optional": false },
            { "cap": "net.host.public", "why": "Opens sites", "optional": optional },
        ]);
        newer.limits = Spec::new(version).limits;
        newer
    };
    let canvas = [Capability::Canvas];
    let waits = InstallState::NeedsConsent {
        version: "1.1.0".into(),
        reason: ConsentReason::CapabilitiesGrew,
    };
    let required = updated(&asking("1.1.0", false), &canvas, false).await;
    assert_eq!(required.state, waits);
    assert_eq!(required.granted, canvas.into());
    let optional = updated(&asking("1.1.0", true), &canvas, false).await;
    assert_eq!(optional.state, InstallState::Active);
    assert_eq!(optional.version, "1.1.0");
    assert_eq!(optional.granted, canvas.into());
}

/// The public web first, and a capability that reads the workspace with an update: together they
/// could send what is read to any site, so the second is a person's to allow like the first.
#[tokio::test]
async fn an_update_that_reads_the_workspace_waits_when_the_public_web_was_there_first() {
    let (key, module) = (publisher(1), wasm(1, 4096));
    let web = json!({ "cap": "net.host.public", "why": "Opens sites", "optional": true });
    let held = [Capability::Canvas, Capability::NetHostPublic];
    let asking = |version, read: Option<bool>| {
        let mut app = Spec::new(version);
        let mut caps = vec![
            json!({ "cap": "canvas", "why": "Draws", "optional": false }),
            web.clone(),
        ];
        caps.extend(
            read.map(|o| json!({ "cap": "nodes.read", "why": "Reads pages", "optional": o })),
        );
        app.capabilities = json!(caps);
        app
    };
    // (how the update asks to read, whether it waits)
    for (read, waits) in [(Some(false), true), (Some(true), false), (None, false)] {
        let kernel = workspace_serving(module.clone()).await;
        let older = asking("1.0.0", None);
        let listing = signed(&older, &key, &module);
        let request = install_request(&older, &key, listing, InstallScope::Workspace, &held, false);
        let AppsResponse::Installed { install } = ask_on(&kernel, "boss", None, request).await
        else {
            panic!("not installed")
        };
        assert_eq!(install.granted, held.into());
        let listing = signed(&asking("1.1.0", read), &key, &module);
        let request = AppsRequest::Update {
            install_id: install.id,
            listing,
        };
        let AppsResponse::Updated { install } = ask_on(&kernel, "boss", None, request).await else {
            panic!("not answered")
        };
        let waiting = matches!(install.state, InstallState::NeedsConsent { .. });
        assert_eq!(waiting, waits, "{read:?}");
        assert_eq!(
            install.granted,
            held.into(),
            "{read:?}: nothing it reads by itself"
        );
    }
}
