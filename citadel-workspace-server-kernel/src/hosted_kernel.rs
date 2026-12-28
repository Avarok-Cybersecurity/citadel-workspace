//! The kernel a hosted server runs (`run_server_on`), assembled from what its host gives: the
//! same `workspace_kernel` the native server builds, with the host's support-grant mirror, TURN
//! sink, app usage meter, billing portal, push targets, wake-notice delivery and mailbox installed, handed to the host
//! before the node starts.

use crate::config::ServerConfig;
use crate::kernel;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_sdk::prelude::{BackendType, NetworkError, StackedRatchet};

/// The hosted kernel. Nothing is read from the environment: the first-connect decision and the
/// workspace structure are `config`'s alone, and every meter is the host's.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn hosted_kernel(
    config: &ServerConfig,
    backend: &BackendType,
    ice_servers: kernel::ice_servers::IceServerSourceHandle,
    sign_in_settings: kernel::sign_in::SignInSettingsHandle,
    telemetry: kernel::telemetry::HostedTelemetry<StackedRatchet>,
    link_quota: kernel::secure_links::quota::LinkQuotaSourceHandle,
    chat_document_limit: kernel::chat_document_limit::ChatDocumentLimitSourceHandle,
    artifact_fetcher: kernel::apps::fetcher::ArtifactFetcherHandle,
    server_egress: kernel::apps::egress::ServerEgressHandle,
    server_identity: std::sync::Arc<kernel::server_identity::ServerIdentity>,
    billing_portal: kernel::billing::BillingPortalHandle,
    push: kernel::push_targets::HostedPush,
    mailbox: std::sync::Arc<dyn kernel::mailbox::MailboxHost>,
    deploy_io: kernel::deployment::DeployIoHandle,
) -> Result<AsyncWorkspaceServerKernel<StackedRatchet>, NetworkError> {
    let mailbox_limits = kernel::mailbox::config::resolve(config.mailbox.as_ref())?;
    let wake_policy = kernel::wake_notices::config::resolve(config.wake.as_ref())?;
    let mailbox_identity = server_identity.clone();
    let workspace_structure = crate::resolve_workspace_structure(config, None)?;
    let first_connect_admin =
        crate::resolve_first_connect_admin(None, config.allow_first_connect_admin)?;
    let mut kernel = crate::workspace_kernel(
        config,
        workspace_structure,
        first_connect_admin,
        ice_servers,
        sign_in_settings,
        link_quota,
        chat_document_limit,
        artifact_fetcher,
        server_egress,
        kernel::apps::storage_entitlement::StorageEntitlement::of(backend),
        telemetry.usage_meter,
        server_identity,
    )
    .await?;
    kernel.set_support_grant_observer(telemetry.support_grants);
    kernel.set_turn_usage_sink(telemetry.turn_usage);
    kernel.set_billing_portal(billing_portal);
    kernel.set_deploy_io(deploy_io);
    kernel.set_push_targets(push.targets);
    kernel.set_wake_sender(push.wake);
    kernel.set_wake_policy(wake_policy);
    let keys = kernel::mailbox::verifier::CertifiedKeys::new(kernel.published_identities());
    kernel.set_mailbox(kernel::mailbox::KernelMailbox::new(
        mailbox,
        mailbox_limits,
        keys,
        mailbox_identity,
    ));
    (telemetry.kernel_ready)(kernel.clone());
    Ok(kernel)
}
