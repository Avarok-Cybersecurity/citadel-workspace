//! Driving `WakeNoticesRequest` through the dispatch every client request takes.
//!
//! The kernel and its store are real (in memory, as for every kernel test). The host's delivery,
//! `WakeNoticeSender`, is the one double: it is the I/O boundary the kernel is built against (the
//! tenant object's Web Push in production), and it records what it was handed so a test can open
//! each device's notice as that device would.

use crate::member_test_utils::GateKernel;
use crate::workspace_test_utils::create_configured_test_kernel;
use crate::workspace_turn_test_utils::test_server_identity;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::secure_links::quota::{FixedLinkQuota, LinkQuota};
use citadel_workspace_server_kernel::kernel::wake_notices::config::{
    WakeLimits, WakeLinkPolicy, WakePolicy,
};
use citadel_workspace_server_kernel::kernel::wake_notices::sender::{
    DeviceNotice, WakeHostRefused, WakeNoticeSender,
};
use citadel_workspace_types::wake_notices::{WakeKind, WakeNoticesRequest, WakeNoticesResponse};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::Mutex;

/// The shipped link lifetime (a day, W4); limits a test reaches in a few sends.
pub const TEST_WAKE_POLICY: WakePolicy = WakePolicy {
    link: WakeLinkPolicy {
        link_ttl_ms: 86_400_000,
    },
    limits: WakeLimits {
        per_pair_burst: 2,
        per_pair_refill_ms: 60_000,
        per_sender_per_hour: 5,
    },
};

/// Each member's devices, and every notice delivered, in order.
#[derive(Default)]
pub struct RecordingWake {
    pub devices: Mutex<HashMap<String, Vec<String>>>,
    pub delivered: Mutex<Vec<(String, WakeKind, Vec<DeviceNotice>)>>,
}

impl RecordingWake {
    pub fn with_devices(self, user: &str, devices: &[&str]) -> Self {
        self.devices.lock().expect("unpoisoned").insert(
            user.to_string(),
            devices.iter().map(|d| d.to_string()).collect(),
        );
        self
    }

    pub fn delivered_count(&self) -> usize {
        self.delivered.lock().expect("unpoisoned").len()
    }
}

#[async_trait::async_trait]
impl WakeNoticeSender for RecordingWake {
    async fn devices(&self, user_id: &str) -> Result<Vec<String>, WakeHostRefused> {
        Ok(self
            .devices
            .lock()
            .expect("unpoisoned")
            .get(user_id)
            .cloned()
            .unwrap_or_default())
    }

    async fn send(
        &self,
        user_id: &str,
        kind: WakeKind,
        notices: Vec<DeviceNotice>,
    ) -> Result<(), WakeHostRefused> {
        self.delivered
            .lock()
            .expect("unpoisoned")
            .push((user_id.to_string(), kind, notices));
        Ok(())
    }
}

/// A kernel with a server identity, the test `[wake]` policy, `host` as its delivery and links
/// for every member.
pub async fn wake_kernel(host: Option<Arc<RecordingWake>>) -> Arc<GateKernel> {
    let identity = test_server_identity();
    create_configured_test_kernel(move |kernel| {
        kernel.set_server_identity(Some(Arc::new(identity)));
        kernel.set_wake_policy(TEST_WAKE_POLICY);
        kernel.set_wake_sender(host.map(|h| h as Arc<dyn WakeNoticeSender>));
        kernel.set_link_quota_source(Some(Arc::new(FixedLinkQuota(LinkQuota::counts(5, 0)))));
    })
    .await
}

pub async fn wake(
    kernel: &GateKernel,
    user: &str,
    request: WakeNoticesRequest,
) -> WakeNoticesResponse {
    match process_command_with_user(
        kernel,
        &WorkspaceProtocolRequest::WakeNotices(request),
        user,
    )
    .await
    .expect("answered, never a transport error")
    {
        WorkspaceProtocolResponse::WakeNotices(answer) => answer,
        other => panic!("not a WakeNotices answer: {other:?}"),
    }
}

pub fn send_to(to: &str, kind: WakeKind) -> WakeNoticesRequest {
    WakeNoticesRequest::Send {
        to: to.to_string(),
        kind,
        target: "/messages".to_string(),
    }
}
