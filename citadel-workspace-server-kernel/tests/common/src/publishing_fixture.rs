//! A workspace whose published pages go up on one shelf: the outside (`DeployIo`, a tenant's
//! Durable Object) as the kernel meets it, holding what was put up, that can be made to fail.

use crate::member_test_utils::{
    insert_user_with_role, join_root, member_holding, seed_role, GateKernel as Kernel,
};
use crate::roles_fixture::{ADMIN_ROLE_ID, MEMBER_ROLE_ID, OWNER_ROLE_ID};
use crate::workspace_test_utils::create_configured_test_kernel;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::deployment::{DeployIo, DeployUnavailable, Placement};
use citadel_workspace_types::public_path::PublicPath;
use citadel_workspace_types::publishing::{
    PublishAddresses, PublishContent, PublishFile, PublishRefusal, PublishingRequest as Req,
    PublishingResponse, PublishingState,
};
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::{
    WorkspaceProtocolRequest, WorkspaceProtocolResponse, WORKSPACE_ROOT_ID,
};
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub struct Shelf {
    pub up: Mutex<Option<(String, Placement)>>,
    pub fails: Mutex<bool>,
    pub no_domain: bool,
}

impl Shelf {
    pub fn html(&self) -> Option<String> {
        let up = self.up.lock().unwrap();
        up.as_ref().map(|(_, p)| p.files[0].text.clone())
    }

    fn reached(&self) -> Result<(), DeployUnavailable> {
        match *self.fails.lock().unwrap() {
            true => Err(DeployUnavailable("the shelf fell".into())),
            false => Ok(()),
        }
    }
}

#[async_trait::async_trait]
impl DeployIo for Shelf {
    fn addresses(&self, path: &PublicPath) -> Result<Option<PublishAddresses>, DeployUnavailable> {
        Ok((!self.no_domain).then(|| PublishAddresses {
            page: format!("https://acme.example{path}"),
            direct: format!("https://acme.pages.example{path}"),
        }))
    }

    async fn place(&self, path: &PublicPath, placed: &Placement) -> Result<(), DeployUnavailable> {
        self.reached()?;
        *self.up.lock().unwrap() = Some((path.to_string(), placed.clone()));
        Ok(())
    }

    async fn placed(&self, _: &PublicPath) -> Result<Option<String>, DeployUnavailable> {
        self.reached()?;
        let up = self.up.lock().unwrap();
        Ok(up.as_ref().map(|(_, p)| p.release_id.clone()))
    }

    async fn remove(&self, _: &PublicPath) -> Result<(), DeployUnavailable> {
        self.reached()?;
        *self.up.lock().unwrap() = None;
        Ok(())
    }
}

/// "editor" holds EditPublishPage alone, "publisher" PublishPage alone, "writer" EditMdx alone,
/// "member" the Member role; "olive" owns the workspace, "adam" administers it.
pub async fn workspace(shelf: Shelf) -> (Arc<Kernel>, Arc<Shelf>) {
    let shelf = Arc::new(shelf);
    let io: Arc<dyn DeployIo> = shelf.clone();
    let kernel = create_configured_test_kernel(|k| k.set_deploy_io(Some(io))).await;
    for (name, position, permission) in [
        ("editor", 210, Permission::EditPublishPage),
        ("publisher", 220, Permission::PublishPage),
        ("writer", 230, Permission::EditMdx),
    ] {
        let role = format!("role-{name}");
        seed_role(&kernel, &role, position, &[permission]).await;
        member_holding(&kernel, name, &role).await;
    }
    for (name, role) in [
        ("olive", OWNER_ROLE_ID),
        ("adam", ADMIN_ROLE_ID),
        ("member", MEMBER_ROLE_ID),
    ] {
        insert_user_with_role(&kernel, name, role).await;
        join_root(&kernel, name).await;
    }
    (kernel, shelf)
}

pub async fn ask(kernel: &Kernel, actor: &str, request: Req) -> PublishingResponse {
    let request = WorkspaceProtocolRequest::Publishing(request);
    match process_command_with_user(kernel, &request, actor).await {
        Ok(WorkspaceProtocolResponse::Publishing(answer)) => answer,
        other => panic!("expected a Publishing answer, got {other:?}"),
    }
}

pub fn done(answer: PublishingResponse) -> PublishingState {
    match answer {
        PublishingResponse::State(state) => *state,
        other => panic!("refused: {other:?}"),
    }
}

pub fn refusal(answer: PublishingResponse) -> PublishRefusal {
    match answer {
        PublishingResponse::Refused { refusal, .. } => refusal,
        other => panic!("not refused: {other:?}"),
    }
}

pub fn root() -> String {
    WORKSPACE_ROOT_ID.to_string()
}

pub fn read() -> Req {
    Req::Read { node_id: root() }
}

pub fn save(html: &str, replaces: Option<&str>) -> Req {
    Req::SaveDraft {
        node_id: root(),
        content: PublishContent {
            title: "Acme".into(),
            description: String::new(),
            files: vec![PublishFile {
                path: "index.html".into(),
                text: html.into(),
            }],
        },
        replaces: replaces.map(str::to_string),
    }
}

pub fn publish(draft_hash: &str) -> Req {
    Req::Publish {
        node_id: root(),
        draft_hash: draft_hash.into(),
    }
}

/// Saves `html` over whatever draft there is, and publishes it.
pub async fn put_out(kernel: &Kernel, html: &str) -> PublishingState {
    let before = done(ask(kernel, "olive", read()).await).draft;
    let saved = done(
        ask(
            kernel,
            "olive",
            save(html, before.as_ref().map(|d| d.hash.as_str())),
        )
        .await,
    );
    done(ask(kernel, "olive", publish(&saved.draft.unwrap().hash)).await)
}
