//! A store whose owner is stopped after a number of writes, as an agent is when its page closes.

use super::numbered::{Said, Store};
use async_trait::async_trait;
use intersession_layer_messaging::{Backend, BackendError, QueueKind, Queued};
use std::sync::{Arc, Mutex};

/// Each value and each row is a write of its own, as the agent's LocalDB makes of a batch. The
/// first `left` happen and none after.
#[derive(Clone)]
pub struct Stops {
    store: Store,
    left: Arc<Mutex<usize>>,
}

type Done = Result<(), BackendError<Said>>;

impl Stops {
    pub fn after(writes: usize, store: &Store) -> Self {
        Self {
            store: store.clone(),
            left: Arc::new(Mutex::new(writes)),
        }
    }

    pub fn stopped(&self) -> bool {
        *self.left.lock().expect("lock") == 0
    }

    fn write(&self) -> Done {
        let mut left = self.left.lock().expect("lock");
        let after = left.checked_sub(1);
        *left = after.ok_or_else(|| BackendError::StorageError("the page was closed".into()))?;
        Ok(())
    }
}

#[async_trait]
impl Backend<Said> for Stops {
    async fn store_outbound(&self, message: Said) -> Done {
        self.write()?;
        self.store.store_outbound(message).await
    }
    async fn store_inbound(&self, message: Said) -> Done {
        self.write()?;
        self.store.store_inbound(message).await
    }
    async fn clear_message_inbound(&self, peer: u64, id: u64) -> Done {
        self.write()?;
        self.store.clear_message_inbound(peer, id).await
    }
    async fn clear_message_outbound(&self, peer: u64, id: u64) -> Done {
        self.write()?;
        self.store.clear_message_outbound(peer, id).await
    }
    async fn clear_messages_outbound(&self, peer: u64, ids: &[u64]) -> Done {
        for id in ids {
            self.clear_message_outbound(peer, *id).await?;
        }
        Ok(())
    }
    async fn get_pending_outbound(&self) -> Result<Vec<Said>, BackendError<Said>> {
        self.store.get_pending_outbound().await
    }
    async fn get_pending_inbound(&self) -> Result<Vec<Said>, BackendError<Said>> {
        self.store.get_pending_inbound().await
    }
    async fn get_queued(&self, queue: QueueKind) -> Result<Vec<Queued<Said>>, BackendError<Said>> {
        self.store.get_queued(queue).await
    }
    async fn commit_inbound(&self, peer: u64, ids: &[u64], values: &[(&str, Vec<u8>)]) -> Done {
        self.store_values_batched(values).await?;
        for id in ids {
            self.clear_message_inbound(peer, *id).await?;
        }
        Ok(())
    }
    async fn store_value(&self, key: &str, value: &[u8]) -> Done {
        self.write()?;
        self.store.store_value(key, value).await
    }
    async fn load_value(&self, key: &str) -> Result<Option<Vec<u8>>, BackendError<Said>> {
        self.store.load_value(key).await
    }
    async fn store_values_batched(&self, entries: &[(&str, Vec<u8>)]) -> Done {
        for (key, value) in entries {
            self.store_value(key, value).await?;
        }
        Ok(())
    }
}
