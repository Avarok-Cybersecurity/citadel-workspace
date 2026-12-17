use crate::roles_fixture::{roles_for, BANNED, MEMBER_ROLE_ID, OWNER_ROLE_ID};
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service_test_common::get_free_port;
use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_internal_service_test_common::{
    self as common, server_test_node_skip_cert_verification,
};
use citadel_logging::info;
use citadel_sdk::prelude::*;
use citadel_workspace_server_kernel::handlers::domain::server_ops::async_domain_server_ops::AsyncDomainServerOperations;
use citadel_workspace_server_kernel::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_workspace_types::structs::User;
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};
use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc::UnboundedReceiver;
use tokio::task::JoinHandle;
use uuid::Uuid;

pub const ADMIN_ID: &str = "admin";

/// Standard admin password used across member tests
pub const ADMIN_PASSWORD: &str = "admin_password";

/// Creates a new internal service with admin user
pub async fn new_internal_service_with_admin(
    bind_address_internal_service: SocketAddr,
) -> Result<
    (
        JoinHandle<
            Result<
                CitadelWorkspaceService<
                    citadel_internal_service_connector::io_interface::tcp::TcpIOInterface,
                    StackedRatchet,
                >,
                NetworkError,
            >,
        >,
        String,
        String,
    ),
    Box<dyn Error>,
> {
    let internal_service_kernel =
        citadel_internal_service::kernel::CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
            bind_address_internal_service,
            citadel_internal_service::SERVER_RECONNECT,
            citadel_internal_service_test_common::test_transfers(),
            citadel_internal_service_test_common::test_launcher(),
            citadel_internal_service_test_common::TEST_SERVER_CERTIFICATE,
            citadel_internal_service_test_common::test_tenant_hosts(),
        )
        .await?;
    let internal_service = NodeBuilder::default()
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_node_type(NodeType::Peer)
        .with_backend(BackendType::InMemory)
        .with_insecure_skip_cert_verification()
        .as_test_agent(&internal_service_kernel)
        .build(internal_service_kernel)?;

    let service_handle = tokio::task::spawn(internal_service);

    tokio::time::sleep(std::time::Duration::from_millis(100)).await;

    let admin_password = Uuid::new_v4().to_string();

    Ok((service_handle, ADMIN_ID.to_string(), admin_password))
}

/// Helper function to create a test user with specified role
///
/// Creates a test user with:
/// - Formatted name based on ID
/// - Specified user role
/// - Empty permissions map (to be populated by tests)
/// - Default metadata
pub fn create_test_user(id: &str, role: &str) -> User {
    User {
        id: id.to_string(),
        name: format!("Test {}", id),
        banned: role == BANNED,
        workspace_roles: roles_for(role),
        permissions: Default::default(),
        metadata: Default::default(),
    }
}

/// Helper to setup a simple test environment for member operations
///
/// Creates a lightweight test environment with:
/// - AsyncWorkspaceServerKernel with admin user pre-configured
/// - AsyncDomainServerOperations for domain management
/// - Logging setup for test debugging
///
/// Returns the kernel and domain operations
pub async fn setup_simple_test_environment() -> (
    Arc<AsyncWorkspaceServerKernel<StackedRatchet>>,
    AsyncDomainServerOperations<StackedRatchet>,
) {
    citadel_logging::setup_log();
    let kernel = Arc::new(
        AsyncWorkspaceServerKernel::<StackedRatchet>::with_workspace_master_password(
            ADMIN_PASSWORD,
        )
        .await
        .expect("Failed to create kernel with admin"),
    );
    let domain_ops = kernel.domain_ops().clone();

    (kernel, domain_ops)
}

/// Sets up the complete test environment with internal service and workspace kernel
pub async fn setup_test_environment() -> Result<
    (
        AsyncWorkspaceServerKernel<StackedRatchet>,
        SocketAddr,
        SocketAddr,
        String,
        String,
    ),
    Box<dyn Error>,
> {
    common::setup_log();

    let bind_address_internal_service: SocketAddr =
        format!("127.0.0.1:{}", get_free_port()).parse().unwrap();

    let (_internal_service, admin_username, admin_password) =
        new_internal_service_with_admin(bind_address_internal_service).await?;

    let workspace_kernel =
        AsyncWorkspaceServerKernel::<StackedRatchet>::with_workspace_master_password(
            &admin_password,
        )
        .await?;

    let (server, server_bind_address) =
        server_test_node_skip_cert_verification(workspace_kernel.clone(), |_| ());

    tokio::task::spawn(server);

    tokio::time::sleep(Duration::from_millis(2000)).await;

    Ok((
        workspace_kernel,
        bind_address_internal_service,
        server_bind_address,
        admin_username,
        admin_password,
    ))
}

/// Registers and connects a user to the test environment
pub async fn register_and_connect_user(
    internal_service_addr: SocketAddr,
    server_addr: SocketAddr,
    username: &str,
    full_name: &str,
) -> Result<
    (
        tokio::sync::mpsc::UnboundedSender<citadel_internal_service_types::InternalServiceRequest>,
        UnboundedReceiver<citadel_internal_service_types::InternalServiceResponse>,
        u64,
    ),
    Box<dyn Error>,
> {
    let to_spawn = vec![common::RegisterAndConnectItems {
        internal_service_addr,
        server_addr,
        full_name,
        username,
        password: "password",
        pre_shared_key: None::<PreSharedKey>,
    }];

    let returned_service_info = common::register_and_connect_to_server(to_spawn).await?;

    let mut service_vec = returned_service_info;

    if let Some(service_handle) = service_vec.pop() {
        Ok(service_handle)
    } else {
        Err("Failed to register and connect user".into())
    }
}

/// Sends a workspace command and waits for the response
pub async fn send_workspace_command(
    to_service: &tokio::sync::mpsc::UnboundedSender<
        citadel_internal_service_types::InternalServiceRequest,
    >,
    from_service: &mut UnboundedReceiver<citadel_internal_service_types::InternalServiceResponse>,
    cid: u64,
    command: WorkspaceProtocolRequest,
) -> Result<WorkspaceProtocolResponse, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let payload = WorkspaceProtocolPayload::Request(command);
    let serialized_command =
        serde_json::to_vec(&payload).map_err(|e| Box::new(e) as Box<dyn Error>)?;

    to_service.send(
        citadel_internal_service_types::InternalServiceRequest::Message {
            cid,
            request_id,
            message: serialized_command,
            peer_cid: None,
            security_level: citadel_internal_service_types::SecurityLevel::Standard,
        },
    )?;

    info!(target: "citadel", "Sent command: {payload:?} with request_id: {request_id}");

    while let Some(response) = from_service.recv().await {
        if let citadel_internal_service_types::InternalServiceResponse::MessageSendSuccess(
            citadel_internal_service_types::MessageSendSuccess {
                request_id: resp_id,
                ..
            },
        ) = &response
        {
            if resp_id.as_ref() == Some(&request_id) {
                info!(target: "citadel", "Received confirmation that message was sent successfully");
                continue;
            }
        }

        if let citadel_internal_service_types::InternalServiceResponse::MessageNotification(
            citadel_internal_service_types::MessageNotification { message, .. },
        ) = &response
        {
            info!(target: "citadel", "Received response: {response:?}");
            let response: WorkspaceProtocolPayload =
                serde_json::from_slice(message).map_err(|e| Box::new(e) as Box<dyn Error>)?;
            let WorkspaceProtocolPayload::Response(response) = response else {
                panic!("Expected WorkspaceProtocolPayload::Response")
            };
            return Ok(*response);
        }
    }

    Err("No response received".into())
}

/// Creates a test room in the specified office
pub async fn create_test_room(
    to_service: &tokio::sync::mpsc::UnboundedSender<
        citadel_internal_service_types::InternalServiceRequest,
    >,
    from_service: &mut UnboundedReceiver<citadel_internal_service_types::InternalServiceResponse>,
    cid: u64,
    office_id: &str,
) -> Result<String, Box<dyn Error>> {
    let create_room_command = WorkspaceProtocolRequest::CreateNode {
        parent_id: Some(office_id.to_string()),
        entity_type: citadel_workspace_types::structs::NodeEntityType::Child("Room".to_string()),
        name: "Test Room".to_string(),
        description: "A test room".to_string(),
        metadata: None,
    };

    match send_workspace_command(to_service, from_service, cid, create_room_command).await? {
        WorkspaceProtocolResponse::Node(node) => Ok(node.id),
        other => Err(format!("Unexpected response when creating room: {:?}", other).into()),
    }
}

/// The kernel type the gate tests drive.
pub type GateKernel = AsyncWorkspaceServerKernel<citadel_sdk::prelude::MonoRatchet>;

/// Insert a user carrying `role`.
///
/// Shared rather than copied: two gate-test files assert against the same
/// fixture, and a fixture that drifts between them would let one file pass
/// while the other tested something subtly different.
pub async fn insert_user_with_role<R: citadel_sdk::prelude::Ratchet>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    id: &str,
    role: &str,
) {
    kernel
        .domain_operations
        .backend_tx_manager
        .insert_user(id.to_string(), create_test_user(id, role))
        .await
        .expect("insert user");
}

/// Put `id` in the root workspace's member list, which is what
/// `is_member_of_domain` consults and therefore what scopes a role grant.
pub async fn join_root<R: citadel_sdk::prelude::Ratchet>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    id: &str,
) {
    let mgr = &kernel.domain_operations.backend_tx_manager;
    let mut workspace = mgr
        .get_workspace(citadel_workspace_server_kernel::WORKSPACE_ROOT_ID)
        .await
        .expect("read workspace")
        .expect("root workspace exists");
    workspace.members.push(id.to_string());
    mgr.insert_workspace(workspace.id.clone(), workspace)
        .await
        .expect("save workspace");
}

/// Add a role to the root workspace's table, as a fixture: the table as an earlier edit left it.
/// The edits themselves are tested through `RolesRequest`.
pub async fn seed_role(
    kernel: &GateKernel,
    id: &str,
    position: u16,
    permissions: &[citadel_workspace_types::structs::Permission],
) {
    let mgr = &kernel.domain_operations.backend_tx_manager;
    let mut roles = mgr
        .get_roles(citadel_workspace_server_kernel::WORKSPACE_ROOT_ID)
        .await
        .expect("read roles");
    roles
        .roles
        .push(citadel_workspace_types::roles::RoleDefinition {
            id: id.to_string(),
            name: id.to_string(),
            permissions: permissions.iter().copied().collect(),
            position,
            color: None,
        });
    mgr.save_roles(citadel_workspace_server_kernel::WORKSPACE_ROOT_ID, &roles)
        .await
        .expect("save roles");
}

/// A member of the root workspace holding table role `role_id`.
pub async fn member_holding(kernel: &GateKernel, id: &str, role_id: &str) {
    let mut user = create_test_user(id, MEMBER_ROLE_ID);
    user.workspace_roles.insert(
        citadel_workspace_server_kernel::WORKSPACE_ROOT_ID.to_string(),
        role_id.to_string(),
    );
    kernel
        .domain_operations
        .backend_tx_manager
        .insert_user(id.to_string(), user)
        .await
        .expect("insert user");
    join_root(kernel, id).await;
}

/// The id of the role `id` holds in the root workspace, as stored.
pub async fn role_id_of(kernel: &GateKernel, id: &str) -> Option<String> {
    kernel
        .domain_operations
        .backend_tx_manager
        .get_user(id)
        .await
        .expect("read user")
        .and_then(|user| {
            user.role_id_in(citadel_workspace_server_kernel::WORKSPACE_ROOT_ID)
                .map(str::to_string)
        })
}

/// A member holding the Owner role, the only one above Admin: nobody else may act on an Admin.
pub async fn an_owner(kernel: &GateKernel, id: &str) {
    insert_user_with_role(kernel, id, OWNER_ROLE_ID).await;
    join_root(kernel, id).await;
}
