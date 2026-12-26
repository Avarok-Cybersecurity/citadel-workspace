//! The owner's operator dashboard (`docs/plans/operator-dashboard/PLAN.md`): the port the agent
//! binary fills when this machine holds an operator key. The kernel never sees the key, a nonce or
//! a signature: it asks the port for a read and passes on the control plane's status and body.
//! Without a port (every agent but the owner's, and every agent in a page) a request is answered
//! `NotAvailable` and nothing is sent anywhere.

use async_trait::async_trait;
use citadel_internal_service_types::OperatorStatsRefusal;

/// What the dashboard reads from the control plane.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OperatorRead {
    Snapshot,
    FetchNew,
}

/// The control plane's answer as it came: its HTTP status and JSON body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OperatorAnswer {
    pub status: u16,
    pub body: String,
}

/// Signs a read with the operator key and sends it (the agent binary's operator_key.rs).
#[async_trait]
pub trait OperatorReads: Send + Sync {
    async fn read(&self, read: OperatorRead) -> Result<OperatorAnswer, OperatorStatsRefusal>;
}
