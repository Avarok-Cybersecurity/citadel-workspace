//! A record port for one agent-wide record, read and written through two functions (ports.rs).

use super::manifest::{digest, RecordDigest};
use super::ports::{RecordPort, Stored};
use super::Refusal;
use async_trait::async_trait;
use citadel_internal_service_types::AccountRecordKey;

/// A port for one agent-wide record, read and written through two functions.
pub(crate) struct SinglePort<Load, Save> {
    pub key: AccountRecordKey,
    pub load: Load,
    pub save: Save,
}

pub(crate) type BoxFuture<'a, T> =
    std::pin::Pin<Box<dyn std::future::Future<Output = T> + Send + 'a>>;

#[async_trait]
impl<Load, Save> RecordPort for SinglePort<Load, Save>
where
    Load: Fn() -> BoxFuture<'static, Result<Option<Vec<u8>>, Refusal>> + Send + Sync,
    Save: Fn(Vec<u8>) -> BoxFuture<'static, Result<(), Refusal>> + Send + Sync,
{
    fn owns(&self, key: AccountRecordKey) -> bool {
        key == self.key
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok((self.load)()
            .await?
            .map(|bytes| (self.key, bytes))
            .into_iter()
            .collect())
    }

    /// An agent-wide record is replaced, never removed: an agent that held one keeps it.
    async fn write(
        &self,
        _key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        if let Some(bytes) = bytes {
            (self.save)(bytes).await?;
        }
        Ok(digest((self.load)().await?.as_deref()))
    }
}
