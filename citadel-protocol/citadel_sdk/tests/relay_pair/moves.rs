//! What the tests of sideways route moves (Direct and TURN, protocol 0.12.14) share: the node
//! setup, a waiting helper, and an ordered stream that straddles a move.

use citadel_io::tokio;
use citadel_sdk::prelude::*;
use std::sync::Arc;
use std::time::Duration;

use super::pair::{data, end, receive_in_order};

/// The class of the relay the tests run (priority 0: one of ours).
pub const TURN: RankedPath = RankedPath::OwnedRelay;
/// A hang guard for a move or a heal, not a latency assertion.
pub const MOVE_WITHIN: Duration = Duration::from_secs(40);
/// Long enough for the selectors to have looked several times (their tick is 2 s).
pub const STAYS_FOR: Duration = Duration::from_secs(8);

/// The local coturn, ranked ours, behind a direct attempt (both paths can work).
pub fn relay(url: &str, user: &str, password: &str) -> TurnRelayConfig {
    let server = TurnServerCredential::new(url, user, password, None)
        .unwrap()
        .with_priority(0);
    TurnRelayConfig::new(vec![server], TurnPolicy::Fallback)
}

/// Quick thresholds for a test: a second's sustain and stay, else the owner's.
pub fn quick() -> PathSwitchConfig {
    PathSwitchConfig {
        sustain: Duration::from_secs(1),
        min_stay: Duration::from_secs(1),
        ..PathSwitchConfig::OWNER_DEFAULT
    }
}

/// A managed node (as the agent runs) with `cfg`; its key-exchange stages signed when `signed`.
pub fn node(me: usize, builder: &mut DefaultNodeBuilder, signed: bool, cfg: PathSwitchConfig) {
    let _ = builder
        .with_link_manager(LinkManagerMode::production().unwrap())
        .with_path_switch_config(cfg);
    if signed {
        let key = crate::kex_identity::Key::new(me as u8 + 1);
        let port: P2pKexIdentities = Arc::new(crate::kex_identity::Store::new(key));
        let _ = builder.with_p2p_kex_identity(port);
    }
}

/// [`node`], for a workspace that asks for its relay before a direct path in a call: media's order
/// until 0.15.31 (`1dbdf345f`), when the owner's became direct first
/// ([`PathRanking::OWNER_DEFAULT`]). Both ends must ask: they agree one order.
pub fn relay_first_node(
    me: usize,
    builder: &mut DefaultNodeBuilder,
    signed: bool,
    cfg: PathSwitchConfig,
) {
    use RankedPath::*;
    let ranking = PathRanking::new(
        &[Direct, Volunteer, OwnedRelay, CloudflareTurn, ServerRelay],
        &[OwnedRelay, CloudflareTurn, Direct, Volunteer, ServerRelay],
    );
    node(me, builder, signed, cfg);
    let _ = builder.with_path_ranking(ranking.unwrap());
}

/// Waits until `cell` is on `path`.
pub async fn reaches(cell: &P2pPathCell, path: P2pPath, me: usize) {
    let mut changes = cell.subscribe();
    tokio::time::timeout(MOVE_WITHIN, changes.wait_for(|s| s.path == path))
        .await
        .unwrap_or_else(|_| panic!("peer {me}: never reached {path:?} (on {:?})", cell.get()))
        .expect("cell gone");
}

/// Asserts `cell` stays on `path` for [`STAYS_FOR`].
pub async fn stays(cell: &P2pPathCell, path: P2pPath, me: usize) {
    let mut changes = cell.subscribe();
    let left = tokio::time::timeout(STAYS_FOR, changes.wait_for(|s| s.path != path)).await;
    assert!(
        left.is_err(),
        "peer {me}: left {path:?} for {:?}",
        cell.get()
    );
}

/// Sends an ordered stream until this end's route is on `target`, and 40 messages more, while
/// reading the peer's: every message exactly once, in order, across the move. `act` runs once
/// the stream is flowing (the move's trigger). Returns how many messages arrived.
pub async fn stream_across(
    tx: &mut PeerChannelSendHalf<StackedRatchet>,
    rx: &mut PeerChannelRecvHalf<StackedRatchet>,
    cell: &P2pPathCell,
    target: P2pPath,
    me: usize,
    act: impl FnOnce(),
) -> u32 {
    let send = async {
        let mut act = Some(act);
        let mut after = None::<u32>;
        let mut seq = 0u32;
        while after.is_none_or(|n| n > 0) {
            tx.send(data(seq)).await.expect("send");
            seq += 1;
            if seq == 20 {
                if let Some(act) = act.take() {
                    act();
                }
            }
            after = match after {
                None if seq > 20 && cell.get() == target => Some(40),
                Some(n) => Some(n - 1),
                None => None,
            };
            tokio::time::sleep(Duration::from_millis(5)).await;
            assert!(seq < 20_000, "peer {me}: never on {target:?}");
        }
        tx.send(end(seq)).await.expect("send");
        seq
    };
    let (sent, got) = tokio::join!(send, receive_in_order(rx, me));
    assert!(
        sent > 60 && got > 60,
        "peer {me}: sent {sent}, received {got}"
    );
    got
}
