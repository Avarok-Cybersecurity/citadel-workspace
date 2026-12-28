//! An agent that ends takes its links with it, while its contacts hold theirs for it to resume.
//! Once it runs again its first dial replaces the held link: the pair talks within seconds, not
//! after the contact's hold, and not after an exchange that waits out its limit.
//!
//! Over the real SDK, with links on their direct path (`carried_contact_support`).

use crate::carried::{pair, Heals, Routes};
use std::error::Error;
use std::time::Duration;

/// The contact's hold: far longer than the test waits.
const HOLDS: Duration = Duration::from_secs(300);
/// Well inside the 30 s an unanswered key exchange waits.
const TALKS_WITHIN: Duration = Duration::from_secs(15);

#[tokio::test(flavor = "multi_thread")]
async fn a_pair_talks_again_seconds_after_one_agent_restarts() -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Routes::Vouched, HOLDS, Heals::AsShipped).await?;
    pair.a_s_agent_restarts().await?;
    // As a window does when it opens the chat.
    tokio::time::timeout(TALKS_WITHIN, pair.a_dials_b())
        .await
        .map_err(|_| "the dial waited out an exchange")??;
    let _ = pair.a_reaches_b(b"after the restart", TALKS_WITHIN).await?;
    Ok(())
}
