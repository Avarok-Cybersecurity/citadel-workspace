//! A person of whom one of everything kept by name is stored.

use crate::kernel::apps::test_manifests::{upload, wasm, Spec};
use crate::kernel::apps::test_runtime::install_spec;
use crate::kernel::apps::test_support::Kernel;
use crate::kernel::chat_attachments::AttachmentIndex;
use crate::kernel::external_apps::records::GrantRecord;
use crate::kernel::secure_links::records::GuestGrant;
use crate::kernel::secure_links::test_support::record as link;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_social::AppReview;
use citadel_workspace_types::secure_links::LinkGrant;
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::telemetry::TelemetryRequest;
use citadel_workspace_types::wake_notices::{WakeFrom, WakePrefs};

/// `inst` in the shared workspace: a role that installs apps.
pub(super) const PERSON: &str = "inst";

/// Every stored key or value naming `PERSON`, but the record of the registration itself and the
/// logs of what happened.
pub(super) fn mentions(kernel: &Kernel) -> Vec<String> {
    let entries = kernel.domain_operations.backend_tx_manager.stored_entries();
    entries
        .into_iter()
        .filter(|(key, _)| !key.contains(".registration.") && !key.ends_with(".audit"))
        .filter(|(key, value)| {
            let quoted = format!("\"{PERSON}\"");
            key.split('.').any(|part| part == PERSON)
                || String::from_utf8_lossy(value).contains(&quoted)
        })
        .map(|(key, _)| key)
        .collect()
}

/// Give `PERSON` one of everything that is kept by name.
pub(super) async fn give_everything(kernel: &mut Kernel) {
    kernel.set_platform_terms_required(true);
    let backend = &kernel.domain_operations.backend_tx_manager;
    upload(kernel, PERSON, &wasm(1, 4096)).await;
    for scope in [
        InstallScope::SelfOnly(PERSON.into()),
        InstallScope::Workspace,
    ] {
        install_spec(
            kernel,
            PERSON,
            scope,
            &[Capability::NodesRead],
            &Spec::new("1.0.0"),
        )
        .await;
    }
    let mut member = backend.get_user(PERSON).await.unwrap().unwrap();
    member
        .permissions
        .insert("room".into(), [Permission::EditMdx].into());
    member.metadata.insert(
        "title".into(),
        citadel_workspace_types::structs::MetadataValue::String("Lead".into()),
    );
    backend.insert_user(PERSON.into(), member).await.unwrap();
    let mut room = backend.get_node("room").await.unwrap().unwrap();
    room.members = vec![PERSON.into(), "bob".into()];
    backend.insert_node("room".into(), room).await.unwrap();

    let mut shared = link("bob", 1, u64::MAX);
    shared.grants = vec![LinkGrant::Members(vec![PERSON.into(), "alice".into()])];
    shared.guests = vec![GuestGrant {
        user: PERSON.into(),
        node: "room".into(),
    }];
    let mut only = link("bob", 2, 5_000);
    only.grants = vec![LinkGrant::Members(vec![PERSON.into()])];
    for link in [shared, only, link(PERSON, 3, 9_000)] {
        backend.insert_link(&link).await.unwrap();
    }
    let grant = GrantRecord {
        grant_id: "g".into(),
        client_id: "c".into(),
        consented: Default::default(),
        consented_at_s: 1,
        consent_origin: "https://app.example".into(),
        auth_time_s: 1,
        last_used_at_s: None,
        epoch: 0,
    };
    backend.save_oauth_grants(PERSON, &[grant]).await.unwrap();
    let prefs = WakePrefs {
        wake_from: WakeFrom::Workspace,
        muted: vec![],
        allowed: vec![],
    };
    backend.save_wake_prefs(PERSON, &prefs).await.unwrap();
    let declined = TelemetryRequest::SetTelemetryConsent { enabled: false };
    crate::kernel::telemetry::serve(kernel, PERSON, &declined, 1)
        .await
        .unwrap();
    let mut files = AttachmentIndex::default();
    files.record_upload("f", 1, PERSON, 1, 5).unwrap();
    backend
        .store_chat_attachment("room", "f", b"x")
        .await
        .unwrap();
    backend
        .save_chat_attachment_index("room", &files)
        .await
        .unwrap();
    let review = |author: &str| AppReview {
        app_id: "com.acme.kanban".into(),
        author: author.into(),
        stars: 5,
        text: String::new(),
        at_ms: 1,
    };
    backend
        .save_app_reviews("com.acme.kanban", &[review(PERSON), review("bob")])
        .await
        .unwrap();
}
