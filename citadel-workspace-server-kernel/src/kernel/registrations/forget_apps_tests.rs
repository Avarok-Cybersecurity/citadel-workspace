use super::forget_apps::*;
use crate::kernel::apps::storage::{key_id, KvIndex, Namespace, StorageLedger, StorageRoot};
use crate::kernel::apps::test_manifests::{upload, wasm, Spec};
use crate::kernel::apps::test_runtime::{install_spec, APP_ID};
use crate::kernel::apps::test_support::{workspace, Kernel};
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::AppInstall;

fn names(all: &[&str]) -> Vec<String> {
    all.iter().map(|name| name.to_string()).collect()
}

async fn made_by_inst(kernel: &Kernel) -> AppInstall {
    upload(kernel, "inst", &wasm(1, 4096)).await;
    let id = install_spec(
        kernel,
        "inst",
        InstallScope::Workspace,
        &[Capability::NodesRead],
        &Spec::new("1.0.0"),
    )
    .await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    backend.app_install(&id).await.unwrap().unwrap()
}

#[tokio::test]
async fn an_install_goes_on_for_whoever_is_left() {
    let kernel = workspace().await;
    let made = made_by_inst(&kernel).await;
    let of = |scope: InstallScope| AppInstall {
        scope,
        ..made.clone()
    };
    let group = |members: &[&str]| InstallScope::GroupChat {
        group_id: "g".into(),
        members: names(members),
    };
    let users = |members: &[&str]| InstallScope::Users(names(members));
    let changed = |scope: InstallScope, by: &str| {
        Fate::Change(Box::new(AppInstall {
            installed_by: by.into(),
            ..of(scope)
        }))
    };
    let pair = InstallScope::PeerChat {
        members: names(&["bob", "inst"]),
    };
    for (scope, expected) in [
        (InstallScope::SelfOnly("inst".into()), Fate::End),
        (pair, Fate::End),
        (users(&["inst"]), Fate::End),
        (group(&["inst"]), Fate::End),
        (users(&["inst", "bob"]), changed(users(&["bob"]), "bob")),
        (
            group(&["bob", "inst", "ed"]),
            changed(group(&["bob", "ed"]), "bob"),
        ),
        (
            InstallScope::Workspace,
            changed(InstallScope::Workspace, ""),
        ),
    ] {
        assert_eq!(
            without_person(&of(scope.clone()), "inst"),
            expected,
            "{scope:?}"
        );
    }
    let untouched = of(users(&["inst", "bob"]));
    assert_eq!(without_person(&untouched, "ed"), Fate::Keep);
}

#[tokio::test]
async fn an_app_holds_nothing_of_a_person_who_is_gone() {
    let kernel = workspace().await;
    made_by_inst(&kernel).await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let shared = StorageRoot {
        app_id: APP_ID.into(),
        scope_key: "workspace".into(),
    };
    // Kept by an uninstall that did not purge it.
    let alone = StorageRoot {
        app_id: APP_ID.into(),
        scope_key: "self:inst".into(),
    };
    let authored = |author: &str| Namespace::NodeAuthored {
        node: "room".into(),
        author: author.into(),
    };
    let theirs = [
        shared.namespace_id(&Namespace::User("inst".into())),
        shared.namespace_id(&authored("inst")),
        alone.namespace_id(&Namespace::Scope),
    ];
    let others = [
        shared.namespace_id(&Namespace::User("bob".into())),
        shared.namespace_id(&authored("bob")),
        shared.namespace_id(&Namespace::Scope),
    ];
    let one_key = KvIndex {
        keys: [("k".to_string(), 1)].into(),
    };
    let roster = shared.roster_id("room");
    for id in theirs.iter().chain(&others) {
        backend.save_kv_index(id, &one_key).await.unwrap();
        backend
            .put_kv_value(id, &key_id("k"), Some(b"v"))
            .await
            .unwrap();
    }
    let authors = KvIndex {
        keys: [("inst".to_string(), 0), ("bob".to_string(), 0)].into(),
    };
    backend.save_kv_index(&roster, &authors).await.unwrap();
    let ledger = |ids: &[&String]| StorageLedger {
        namespaces: ids.iter().map(|id| (id.to_string(), 2)).collect(),
        blobs: Default::default(),
    };
    let in_shared: Vec<&String> = theirs[..2].iter().chain(&others).chain([&roster]).collect();
    backend
        .save_app_ledger(&shared, &ledger(&in_shared))
        .await
        .unwrap();
    backend
        .save_app_ledger(&alone, &ledger(&[&theirs[2]]))
        .await
        .unwrap();

    forget_apps(&kernel, "inst").await.unwrap();

    for (ids, expected) in [(&theirs, None), (&others, Some(b"v".to_vec()))] {
        for id in ids {
            let value = backend.kv_value(id, &key_id("k")).await.unwrap();
            assert_eq!(value, expected);
        }
    }
    let left = backend.kv_index(&roster).await.unwrap();
    assert_eq!(left.keys.into_keys().collect::<Vec<_>>(), ["bob"]);
    let kept: Vec<&String> = others.iter().chain([&roster]).collect();
    assert_eq!(backend.app_ledger(&shared).await.unwrap(), ledger(&kept));
    assert!(backend.app_ledger(&alone).await.unwrap().is_empty());
}
