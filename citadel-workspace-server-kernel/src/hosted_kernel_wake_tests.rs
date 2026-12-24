//! A hosted kernel delivers wake notices through what its host passed, and sends none without.

use crate::hosted_kernel_tests::{hosted_with, hosted_with_push};
use crate::kernel::apps::usage_meter::{CountingMeter, UsageMeter};
use std::sync::Arc;

/// Delivers nothing: only its presence is under test.
struct NoDelivery;

#[async_trait::async_trait]
impl crate::kernel::wake_notices::sender::WakeNoticeSender for NoDelivery {
    async fn devices(
        &self,
        _: &str,
    ) -> Result<Vec<String>, crate::kernel::wake_notices::sender::WakeHostRefused> {
        Ok(Vec::new())
    }

    async fn send(
        &self,
        _: &str,
        _: citadel_workspace_types::wake_notices::WakeKind,
        _: Vec<crate::kernel::wake_notices::sender::DeviceNotice>,
    ) -> Result<(), crate::kernel::wake_notices::sender::WakeHostRefused> {
        Ok(())
    }
}

#[tokio::test]
async fn a_hosted_kernel_sends_wake_notices_through_its_host_and_only_then() {
    let meter = || Arc::new(CountingMeter::default()) as Arc<dyn UsageMeter>;
    let with = crate::kernel::push_targets::HostedPush {
        targets: None,
        wake: Some(Arc::new(NoDelivery)),
    };
    let slot = hosted_with_push(meter(), with).await;
    assert!(slot
        .lock()
        .as_ref()
        .expect("handed")
        .wake_sender()
        .is_some());
    let slot = hosted_with(meter()).await;
    assert!(slot
        .lock()
        .as_ref()
        .expect("handed")
        .wake_sender()
        .is_none());
}
