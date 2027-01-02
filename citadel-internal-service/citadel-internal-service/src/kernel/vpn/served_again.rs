//! Whom an account's exit served last, kept in its store. An agent started again holds none of
//! its connections, while the other end of each waits for it to come back: the end that lost
//! them dials, so an exit that starts has those it served last reached again.

use std::future::Future;
use std::time::Duration;

use citadel_sdk::logging::warn;

use super::meet::REACH_FOR;
use super::store::StoreError;
use crate::kernel::conversations::kv::ConversationKv;

const SERVED: &str = "agent:vpn-served";
/// How often who is served is looked at.
const LOOK_EVERY: Duration = Duration::from_secs(2);

/// Has `reach` reach each account the exit served last, and keeps whom it serves now, as `users`
/// says. One that is not back while it is reached for stays kept. Runs until it is dropped.
pub(crate) async fn keep<F: Future<Output = ()>>(
    store: &dyn ConversationKv,
    users: impl Fn() -> Vec<u64>,
    reach: impl Fn(u64),
    wait: impl Fn(Duration) -> F,
) {
    let last = match load(store).await {
        Ok(last) => last,
        Err(why) => {
            warn!(target: "citadel", "[VPN] whom the exit served last is unreadable, so nobody is reached: {why:?}");
            Vec::new()
        }
    };
    last.iter().for_each(|peer| reach(*peer));
    let (mut kept, mut waited) = (last.clone(), Duration::ZERO);
    loop {
        wait(LOOK_EVERY).await;
        waited = waited.saturating_add(LOOK_EVERY);
        let awaited: &[u64] = if waited < REACH_FOR { &last } else { &[] };
        let served = with(users(), awaited);
        if served == kept {
            continue;
        }
        match save(store, &served).await {
            Ok(()) => kept = served,
            Err(why) => {
                warn!(target: "citadel", "[VPN] whom the exit serves is not kept: {why:?}")
            }
        }
    }
}

fn with(mut users: Vec<u64>, awaited: &[u64]) -> Vec<u64> {
    users.extend(awaited);
    users.sort_unstable();
    users.dedup();
    users
}

async fn load(store: &dyn ConversationKv) -> Result<Vec<u64>, StoreError> {
    let Some(bytes) = store.get(SERVED).await.map_err(StoreError::Io)? else {
        return Ok(Vec::new());
    };
    serde_json::from_slice(&bytes)
        .map_err(|why| StoreError::Io(format!("{SERVED} is unreadable: {why}")))
}

async fn save(store: &dyn ConversationKv, served: &[u64]) -> Result<(), StoreError> {
    let bytes = serde_json::to_vec(served).map_err(|why| StoreError::Io(why.to_string()))?;
    store.set(SERVED, bytes).await.map_err(StoreError::Io)
}

#[cfg(test)]
#[path = "served_again_tests.rs"]
mod tests;
