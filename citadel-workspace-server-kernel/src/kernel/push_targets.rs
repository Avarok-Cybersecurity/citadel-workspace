//! `GetPushKey`, `RegisterPushTarget`, `UnregisterPushTarget`: where a member's device can be
//! woken while its app is closed (MultipathMessenger part 3.6).
//!
//! The kernel decides WHO may register; it never pushes. Pushing needs the subscription's
//! endpoint and the server's signing key, which only the host holds (a Durable Object, through
//! Web Push), so the host passes a `PushTargetHost` when it builds the kernel. A kernel built
//! with none answers `PushUnavailable`: no default push service, no silent success.

use crate::kernel::push_wake_keys::wake_key_vouched;
use citadel_user::device_roster::PublishedRevocations;
use citadel_workspace_types::roles::RoleDefinition;
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::WorkspaceProtocolResponse;
use std::sync::Arc;

/// A device's subscription as the member hands it in, with the device's ML-KEM-768 wake key.
/// The host validates all of it (endpoint, keys) and refuses a subscription without a wake key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PushSubscriptionIn {
    pub device_id: String,
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
    pub wake_key: String,
    /// The device's certificate (base64url bincode), which must name `wake_key` (push_wake_keys.rs).
    pub device_certificate: String,
}

/// Why the host stored nothing, in words fit to show the member.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PushRefused(pub String);

/// The host capability that keeps push targets, scoped by (account, device).
#[async_trait::async_trait]
pub trait PushTargetHost: Send + Sync {
    /// The VAPID public key, base64url.
    fn application_server_key(&self) -> String;
    async fn register(&self, user_id: &str, sub: &PushSubscriptionIn) -> Result<(), PushRefused>;
    async fn unregister(&self, user_id: &str, device_id: &str) -> Result<(), PushRefused>;
    /// Forgets every device's target of `user_id`, and anything pending for them.
    async fn forget_member(&self, user_id: &str) -> Result<(), PushRefused>;
}

/// The capability as the kernel holds it: absent unless the host passed one.
pub type PushTargetHostHandle = Option<Arc<dyn PushTargetHost>>;

/// What a hosted server's host gives for push: where members' devices subscribe, and what
/// delivers wake notices to them (`kernel::wake_notices::sender`). Either may be absent.
pub struct HostedPush {
    pub targets: PushTargetHostHandle,
    pub wake: crate::kernel::wake_notices::sender::WakeNoticeSenderHandle,
}

pub(crate) const NOT_CONFIGURED: &str = "this workspace server does not send push notifications";
pub(crate) const NO_WAKE_KEY: &str =
    "this workspace server has no identity to sign its notices with";
pub(crate) const REFUSED: &str = "push notifications are for members of this workspace";

/// `user_id` is no longer a member (removed or banned): every push target of the account goes, so
/// none of its devices is woken for this workspace again. A host that could not forget them is
/// logged, never in the way of the removal: membership is what was asked to change, and it is
/// also what `push_for` checks, so the account can register nothing new meanwhile.
pub async fn forget_member(host: &PushTargetHostHandle, user_id: &str) {
    let Some(host) = host else {
        return;
    };
    if let Err(PushRefused(why)) = host.forget_member(user_id).await {
        citadel_logging::error!(target: "citadel", "{user_id} is no longer a member but keeps their push targets: {why}");
    }
}

/// What a member asked for.
pub enum PushRequest {
    Key,
    Register(PushSubscriptionIn),
    Unregister { device_id: String },
}

/// Whether an account holding `role` may have its devices woken: one that may read messages,
/// since a wake is only ever to fetch them. `None` (removed, non-member, role gone) may not.
pub fn may_register_push(role: Option<&RoleDefinition>) -> bool {
    role.is_some_and(|role| role.grants(Permission::ReadMessages))
}

/// The answer, once eligibility and, for a registration, the account's published identity are
/// known. `wake_verifying_key` is the server's ML-DSA-44 wake key, base64url, which a device checks
/// each notice with (`wake_notices::signer`); none on a server not yet given its identity, which
/// gives no key rather than one its notices would not be signed with.
pub async fn answer(
    host: &PushTargetHostHandle,
    eligible: bool,
    user_id: &str,
    request: PushRequest,
    published: Option<&PublishedRevocations>,
    wake_verifying_key: Option<&str>,
) -> WorkspaceProtocolResponse {
    let unavailable = |reason: &str| WorkspaceProtocolResponse::PushUnavailable {
        reason: reason.to_string(),
    };
    let Some(host) = host else {
        return unavailable(NOT_CONFIGURED);
    };
    if !eligible {
        return unavailable(REFUSED);
    }
    match request {
        PushRequest::Key => match wake_verifying_key {
            Some(wake_verifying_key) => WorkspaceProtocolResponse::PushKey {
                application_server_key: host.application_server_key(),
                wake_verifying_key: Some(wake_verifying_key.to_string()),
            },
            None => unavailable(NO_WAKE_KEY),
        },
        PushRequest::Register(sub) => match wake_key_vouched(&sub, published) {
            Err(reason) => unavailable(&reason),
            Ok(()) => match host.register(user_id, &sub).await {
                Ok(()) => WorkspaceProtocolResponse::PushTargetRegistered {
                    device_id: sub.device_id,
                },
                Err(PushRefused(reason)) => unavailable(&reason),
            },
        },
        PushRequest::Unregister { device_id } => match host.unregister(user_id, &device_id).await {
            Ok(()) => WorkspaceProtocolResponse::PushTargetUnregistered { device_id },
            Err(PushRefused(reason)) => unavailable(&reason),
        },
    }
}
