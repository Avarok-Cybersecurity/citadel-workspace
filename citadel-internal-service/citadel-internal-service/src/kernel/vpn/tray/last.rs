//! Whose VPN a person turned on last, kept by the agent: the one a click turns on again.

use crate::kernel::conversations::kv::ConversationKv;
use crate::kernel::vpn::store::StoreError;

/// The account whose VPN a person turned on last on this agent.
const KEY: &str = "agent:vpn-last-account";

pub(crate) async fn note(agent: &dyn ConversationKv, cid: u64) -> Result<(), StoreError> {
    let bytes = cid.to_string().into_bytes();
    agent.set(KEY, bytes).await.map_err(StoreError::Io)
}

pub(crate) async fn last(agent: &dyn ConversationKv) -> Result<Option<u64>, StoreError> {
    let Some(bytes) = agent.get(KEY).await.map_err(StoreError::Io)? else {
        return Ok(None);
    };
    let cid = std::str::from_utf8(&bytes)
        .ok()
        .and_then(|cid| cid.parse().ok());
    cid.map(Some)
        .ok_or_else(|| StoreError::Io(format!("{KEY} is unreadable")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kernel::conversations::kv::MemoryKv;

    #[tokio::test]
    async fn the_last_account_is_read_back_and_a_broken_record_is_no_account() {
        let agent = MemoryKv::default();
        assert_eq!(last(&agent).await, Ok(None));
        note(&agent, 7).await.unwrap();
        note(&agent, u64::MAX).await.unwrap();
        assert_eq!(last(&agent).await, Ok(Some(u64::MAX)));
        agent.set(KEY, b"x".to_vec()).await.unwrap();
        assert!(last(&agent).await.is_err());
    }
}
