//! A client-server rekey of the test's own. Rounds start on their own too: every message starts one
//! when it can (`SecrecyMode::BestEffort`), and so does the frame each end sends to open its
//! negotiation lane when it splits its channel. While this end is answering a round the other
//! began, a rekey asked for is refused with `None`: that round installs a new version itself.

use super::journal_rig::PATIENCE;
use citadel_io::tokio;
use citadel_sdk::prelude::*;
use std::time::Duration;

/// The ratchet's version after a round this call started, asked for again while another runs.
pub async fn rekeyed(
    conn: &CitadelClientServerConnection<StackedRatchet>,
) -> Result<u32, NetworkError> {
    let rekeyed = async {
        loop {
            if let Some(version) = conn.rekey().await? {
                return Ok(version);
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    };
    tokio::time::timeout(PATIENCE, rekeyed)
        .await
        .expect("no rekey of the test's own ran")
}
