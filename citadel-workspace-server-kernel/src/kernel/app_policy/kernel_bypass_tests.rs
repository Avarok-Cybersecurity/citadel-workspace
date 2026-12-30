//! An app the rules block for someone, or that needs something they block, is refused on every
//! route the server decides, and on none for anyone else. Each route is shown open first.

use super::test_policy::*;
use crate::kernel::apps::kernel_call_tests::set;
use crate::kernel::apps::kernel_peer_tests::{authorize, consent, topic_group};
use crate::kernel::apps::test_ihttp::{advertise, head, send, user, ALICE, BOB};
use crate::kernel::apps::test_manifests::{wasm, Spec};
use crate::kernel::apps::test_runtime::{ask_on, call, API_HOST};
use crate::kernel::apps::test_support::Kernel;
use crate::kernel::cid_attribution::CidAttribution;
use citadel_app_sdk_types::calls::KvBackend;
use citadel_app_sdk_types::HostReply;
use citadel_app_signature::sha256;
use citadel_workspace_types::app_policy::PolicyEffect::{Allow, Block};
use citadel_workspace_types::app_policy::{PolicySubject, SetupChoice};
use citadel_workspace_types::apps::peer::PeerDirection;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use serde_json::json;
use std::collections::BTreeSet;

/// Which of the routes answer alice, whose peer is bob. `stream` is new at every asking.
async fn routes(kernel: &Kernel, id: &str, stream: u64) -> Vec<(&'static str, bool)> {
    let install_id = || id.to_string();
    let as_alice = |request| ask_on(kernel, "alice", Some(ALICE), request);
    let write = set(KvBackend::User, "card", b"1");
    let called: HostReply<()> = call(kernel, "alice", id, &write).await;
    let release = AppsRequest::GetRelease {
        install_id: install_id(),
    };
    let artifact = AppsRequest::FetchArtifact {
        sha256: hex::encode(sha256(&wasm(1, 4096))),
        index: 0,
    };
    let network = AppsRequest::HostNetGrant {
        install_id: install_id(),
        tag: 1,
    };
    let reached = match as_alice(network).await {
        AppsResponse::HostNetGrant { grant, .. } => grant.is_some_and(|g| !g.hosts.is_empty()),
        other => panic!("{other:?}"),
    };
    let bytes = head(stream, "workspace");
    let sent = send(kernel, "alice", ALICE, id, user("bob"), bytes).await;
    let peer = authorize(kernel, id, BOB, PeerDirection::Call).await;
    let topic = topic_group(kernel, "alice", id, None).await;
    let served = advertise(kernel, "alice", Some(ALICE), id).await;
    let released = as_alice(release).await;
    let fetched = as_alice(artifact).await;
    vec![
        ("Call", matches!(called, HostReply::Ok(_))),
        (
            "GetRelease",
            matches!(released, AppsResponse::Release { .. }),
        ),
        (
            "FetchArtifact",
            matches!(fetched, AppsResponse::ArtifactChunk { .. }),
        ),
        ("IhttpSend", sent == AppsResponse::IhttpSent),
        (
            "AdvertiseService",
            matches!(served, AppsResponse::Advertised { .. }),
        ),
        (
            "TopicGroup",
            matches!(topic, AppsResponse::TopicGroup { .. }),
        ),
        (
            "AuthorizePeer",
            matches!(peer, AppsResponse::PeerAuthorized { .. }),
        ),
        ("HostNetGrant", reached),
    ]
}

fn answering(routes: &[(&'static str, bool)], open: bool) -> Vec<&'static str> {
    let matching = routes.iter().filter(|(_, answered)| *answered == open);
    matching.map(|(name, _)| *name).collect()
}

/// The app installed, rules set up that allow all it asks for, both members consenting.
async fn open_to_all() -> (Kernel, String, CidAttribution) {
    let (kernel, id) = with_app(false).await;
    for who in ["alice", "bob"] {
        consent(&kernel, who, &id, true).await;
    }
    let bob = kernel.connected_users.attribute(BOB, "bob".to_string());
    advertise(&kernel, "bob", Some(BOB), &id).await;
    let unset = routes(&kernel, &id, 0).await;
    assert!(answering(&unset, false).is_empty(), "not set up: {unset:?}");
    set_up(&kernel, "boss", SetupChoice::MostApps, true).await;
    let serving = change(PolicySubject::Everyone, vec![rule(Allow, &[PEER_SERVE])]);
    assert_eq!(saved(&edit(&kernel, "boss", serving).await), Some(2));
    (kernel, id, bob)
}

#[tokio::test]
async fn a_blocked_app_is_refused_on_every_route() {
    let subjects = [member("alice"), role("member"), PolicySubject::Everyone];
    let blocks = ["app:com.acme.kanban", "storage.user"];
    for subject in &subjects {
        for blocked in blocks {
            let (kernel, id, _bob) = open_to_all().await;
            advertise(&kernel, "bob", Some(BOB), &id).await;
            let before = routes(&kernel, &id, 1).await;
            assert!(answering(&before, false).is_empty(), "{before:?}");
            let block = change(subject.clone(), vec![rule(Block, &[blocked])]);
            assert_eq!(saved(&edit(&kernel, "boss", block).await), Some(3));
            advertise(&kernel, "bob", Some(BOB), &id).await;
            let after = routes(&kernel, &id, 2).await;
            assert!(
                answering(&after, true).is_empty(),
                "{subject:?} {blocked}: {after:?}"
            );
        }
    }
}

/// Only alice is blocked: bob's app goes on, and hers cannot be reached through his.
#[tokio::test]
async fn nobody_else_loses_the_app() {
    let (kernel, id, _bob) = open_to_all().await;
    let block = change(member("alice"), vec![rule(Block, &["app:com.acme.kanban"])]);
    edit(&kernel, "boss", block).await;
    let write = set(KvBackend::User, "card", b"1");
    let bobs: HostReply<()> = call(&kernel, "bob", &id, &write).await;
    assert!(matches!(bobs, HostReply::Ok(_)));
    let _alice = kernel.connected_users.attribute(ALICE, "alice".to_string());
    let request = AppsRequest::AuthorizePeer {
        install_id: id.clone(),
        peer_cid: ALICE,
        direction: PeerDirection::Call,
    };
    let peer = ask_on(&kernel, "bob", Some(BOB), request).await;
    assert!(matches!(peer, AppsResponse::Refused(_)), "{peer:?}");
}

/// Another app is no way to one that is blocked for whoever asks.
#[tokio::test]
async fn a_blocked_app_is_not_reached_through_another() {
    let (kernel, id, _bob) = open_to_all().await;
    let mut other = Spec::new("1.0.0");
    other.id = "com.acme.caller";
    other.capabilities = json!([
        { "cap": "canvas", "why": "Draws", "optional": false },
        { "cap": "ihttp.call", "why": "Reads", "optional": false, "targets": [APP] },
    ]);
    let caps = [Capability::Canvas, Capability::IhttpCall];
    let installed = try_install(&kernel, "boss", &other, InstallScope::Workspace, &caps).await;
    let AppsResponse::Installed { install } = installed else {
        panic!("{installed:?}")
    };
    advertise(&kernel, "bob", Some(BOB), &id).await;
    let ask = |stream| {
        let bytes = head(stream, "workspace");
        send(&kernel, "alice", ALICE, &install.id, user("bob"), bytes)
    };
    assert_eq!(ask(1).await, AppsResponse::IhttpSent);
    let block = change(member("alice"), vec![rule(Block, &["app:com.acme.kanban"])]);
    edit(&kernel, "boss", block).await;
    let refused = ask(2).await;
    assert!(matches!(refused, AppsResponse::Refused(_)), "{refused:?}");
}

/// What an app can do without is taken from it by itself; the rest goes on.
#[tokio::test]
async fn an_optional_permission_blocked_closes_its_routes_alone() {
    let host = format!("net.host:{API_HOST}:443");
    let closes: [(&str, &[&str]); 5] = [
        (&host, &["HostNetGrant"]),
        ("ihttp.call", &["IhttpSend"]),
        ("ihttp.call:com.acme.kanban", &["IhttpSend"]),
        ("ihttp.serve", &["IhttpSend", "AdvertiseService"]),
        ("ihttp.p2p.call", &["AuthorizePeer"]),
    ];
    for (blocked, closed) in closes {
        let (kernel, id, _bob) = open_to_all().await;
        // A family is blocked for the person: their layer is closer than the exact allowance.
        let block = change(member("alice"), vec![rule(Block, &[blocked])]);
        edit(&kernel, "boss", block).await;
        let everyone = change(PolicySubject::Everyone, vec![rule(Block, &["ihttp.serve"])]);
        if blocked == "ihttp.serve" {
            edit(&kernel, "boss", everyone).await;
        }
        advertise(&kernel, "bob", Some(BOB), &id).await;
        let now = routes(&kernel, &id, 1).await;
        assert_eq!(answering(&now, false), closed, "{blocked}");
    }
}

/// Internal HTTP already open ends when the rules stop it, both ends' adverts included.
#[tokio::test]
async fn a_change_ends_the_relay_it_disallows() {
    let (kernel, id, _bob) = open_to_all().await;
    for (who, cid) in [("alice", ALICE), ("bob", BOB)] {
        advertise(&kernel, who, Some(cid), &id).await;
    }
    let users = || -> BTreeSet<String> {
        let uses = kernel.apps_relay().lock().in_use();
        uses.into_iter().map(|used| used.username).collect()
    };
    assert_eq!(users(), ["alice", "bob"].map(String::from).into());
    let block = change(member("alice"), vec![rule(Block, &["app:com.acme.kanban"])]);
    edit(&kernel, "boss", block).await;
    assert_eq!(users(), ["bob".to_string()].into());
}
