//! Patches the server takes by itself: from the releases it is built with and from the workspace
//! registry, for every install that is due, however often it is interrupted or runs at once.

use super::test_ihttp::*;
use super::test_manifests::*;
use super::test_runtime::{install_spec, runtime_spec};
use super::test_support::{ask, workspace};
use super::test_updates::*;
use crate::kernel::command_processor::apps_auto_update::{run_due, UPDATES_ACTOR};
use citadel_ihttp_types::IhttpFrameKind;
use citadel_sdk::prelude::NetKernel;
use citadel_workspace_types::apps::InstallScope;
use citadel_workspace_types::apps_install::InstallState;
use citadel_workspace_types::apps_protocol::{AppsRequest, ListingOffer};
use citadel_workspace_types::apps_responses::AppsResponse;
use std::time::Duration;

/// A member's app, installed for nobody else, after the server starts with a newer patch.
#[tokio::test]
async fn an_app_only_one_member_has_is_on_the_patch_once_the_server_restarted() {
    let kernel = workspace().await;
    built_with(&kernel, "0.2.1").await;
    kernel.on_start().await.expect("started");
    let id = install(
        &kernel,
        "inst",
        "0.2.1",
        InstallScope::SelfOnly("inst".into()),
    )
    .await;
    let before = read(&kernel, &id).await;

    built_with(&kernel, "0.2.2").await;
    kernel.on_start().await.expect("started again");
    for _ in 0..200 {
        if read(&kernel, &id).await.version != "0.2.1" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let now = read(&kernel, &id).await;
    assert_eq!(
        (now.version.as_str(), &now.state),
        ("0.2.2", &InstallState::Active)
    );
    assert_eq!(
        now.previous.unwrap().version,
        "0.2.1",
        "kept for going back"
    );
    assert_eq!((now.scope, now.granted), (before.scope, before.granted));
    assert_eq!(
        updates_logged(&kernel).await,
        [(UPDATES_ACTOR.to_string(), id)]
    );
}

#[tokio::test]
async fn a_patch_published_in_the_workspace_is_taken_by_the_installs_from_there() {
    let kernel = workspace().await;
    let publish = |version| {
        let offer = signed(&Spec::new(version), &publisher(1), &wasm(1, 4096));
        let ListingOffer::Signed {
            manifest_bytes,
            signature,
        } = offer
        else {
            panic!("signed")
        };
        AppsRequest::Publish {
            manifest_bytes,
            signature,
        }
    };
    upload(&kernel, "boss", &wasm(1, 4096)).await;
    ask(&kernel, "boss", publish("1.0.0")).await;
    let entry_id = "com.acme.kanban".to_string();
    let (key, spec) = (publisher(1), Spec::new("1.0.0"));
    let listing = ListingOffer::Registry { entry_id };
    let request = install_request(&spec, &key, listing, InstallScope::Workspace, CAPS, false);
    let AppsResponse::Installed { install } = ask(&kernel, "boss", request).await else {
        panic!("installed")
    };
    let published = ask(&kernel, "boss", publish("1.0.1")).await;
    assert!(
        matches!(published, AppsResponse::Published { .. }),
        "{published:?}"
    );
    run_due(&kernel).await.unwrap();
    assert_eq!(read(&kernel, &install.id).await.version, "1.0.1");
}

/// 40 installs, more than two steps' worth: stopped after the first and run by two at once
/// afterwards, each install is updated, and logged, exactly once.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn many_installs_are_updated_once_each_through_a_stop_and_two_at_once() {
    let kernel = workspace().await;
    let first = install_after_building(&kernel, "1.0.0").await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let template = read(&kernel, &first).await;
    let mut ids = vec![first];
    let people = ["boss", "mgr", "inst", "ed", "alice", "bob", "carol"];
    for n in 0..39 {
        let mut copy = template.clone();
        copy.id = format!("copy-{n:02}");
        copy.scope = InstallScope::SelfOnly(people[n % 7].to_string());
        backend.save_app_install(&copy).await.unwrap();
        ids.push(copy.id);
    }
    run_due(&kernel).await.unwrap();
    built_with(&kernel, "1.0.1").await;
    let stopped = {
        let kernel = kernel.clone();
        tokio::spawn(async move { run_due(&kernel).await })
    };
    let mut halfway = backend.updates_due().await.unwrap().unwrap();
    for _ in 0..5_000 {
        if halfway.after.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(1)).await;
        halfway = backend.updates_due().await.unwrap().unwrap();
    }
    stopped.abort();
    let _ = stopped.await;
    let done = updates_logged(&kernel).await.len();
    assert!((1..40).contains(&done), "stopped in the middle: {done}");
    assert_eq!(halfway.apps.len(), 1);

    let (one, other) = tokio::join!(run_due(&kernel), run_due(&kernel));
    one.and(other).unwrap();
    for id in &ids {
        assert_eq!(read(&kernel, id).await.version, "1.0.1", "{id}");
    }
    let mut logged: Vec<String> = updates_logged(&kernel)
        .await
        .into_iter()
        .map(|l| l.1)
        .collect();
    logged.sort();
    ids.sort();
    assert_eq!(logged, ids);
    let due = backend.updates_due().await.unwrap().unwrap();
    assert!(due.apps.is_empty() && due.after.is_none(), "{due:?}");
}

/// A release that comes while the installs are looked at for the one before is not missed.
#[tokio::test]
async fn a_release_that_comes_meanwhile_is_looked_at_as_well() {
    let kernel = workspace().await;
    install_after_building(&kernel, "1.0.0").await;
    run_due(&kernel).await.unwrap();
    let backend = &kernel.domain_operations.backend_tx_manager;
    let mark = || backend.mark_updates_due("com.acme.kanban");
    mark().await.unwrap();
    let looked_at = backend.updates_due().await.unwrap().unwrap();
    mark().await.unwrap();
    assert_ne!(backend.updates_due().await.unwrap().unwrap(), looked_at);

    let mut halfway = looked_at;
    halfway.after = Some(("workspace".to_string(), "an install".to_string()));
    backend.save_updates_due(&halfway).await.unwrap();
    mark().await.unwrap();
    let due = backend.updates_due().await.unwrap().unwrap();
    assert_eq!(due.after, None, "from the first install again");
}

/// An open app goes on with the version it runs: a request it has under way is still answered.
#[tokio::test]
async fn an_app_open_during_the_update_keeps_working() {
    let kernel = workspace().await;
    let spec = |version| Spec {
        version,
        ..runtime_spec()
    };
    built_with_app(&kernel, &spec("1.0.0")).await;
    let everyone = InstallScope::Workspace;
    let id = install_spec(&kernel, "boss", everyone, BOTH, &spec("1.0.0")).await;
    let advertised = advertise(&kernel, "bob", Some(BOB), &id).await;
    assert!(refused(&advertised).is_none(), "{advertised:?}");
    let mut bob = kernel.subscribe_broadcast();
    let asked = send(
        &kernel,
        "alice",
        ALICE,
        &id,
        user("bob"),
        head(1, "workspace"),
    )
    .await;
    assert!(refused(&asked).is_none(), "{asked:?}");

    let stream = pushed(&mut bob, BOB).2.stream;

    built_with_app(&kernel, &spec("1.0.1")).await;
    run_due(&kernel).await.unwrap();
    assert_eq!(read(&kernel, &id).await.version, "1.0.1");

    let mut alice = kernel.subscribe_broadcast();
    let reply = IhttpFrameKind::ResponseHead {
        status: 200,
        headers: vec![],
        body_len: Some(0),
    };
    let answered = send(
        &kernel,
        "bob",
        BOB,
        &id,
        user("alice"),
        frame(stream, reply),
    )
    .await;
    assert!(refused(&answered).is_none(), "{answered:?}");
    assert_eq!(pushed(&mut alice, ALICE).0, "bob");
}
