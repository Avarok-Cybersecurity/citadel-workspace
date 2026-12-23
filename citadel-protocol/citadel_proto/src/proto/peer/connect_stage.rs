//! The stages of a peer connect, one info line each, so the shipped log filter (`citadel=info`)
//! shows which stage a stalled connect stopped at. The stage's detail is debug on the same target,
//! which a diagnostic run raises alone (`citadel::peer_connect=debug`) without the rest of the
//! protocol's chatter. Every line carries `[peer-connect]`, which is what log readers match.

use std::fmt;

/// The log target of a peer connect's stages and their detail. Beneath `citadel`, so the shipped
/// filter's level applies to it unless a filter names it.
pub const PEER_CONNECT_TARGET: &str = "citadel::peer_connect";

/// One stage of a peer connect, in the order a successful one passes them.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ConnectStage {
    /// The initiator's first key-exchange message, once both sides accepted.
    KexStage0Sent,
    KexStage0Received,
    KexStage1Sent,
    KexStage1Received,
    KexStage2Sent,
    KexStage2Received,
    /// The virtual connection over the server exists on this side.
    ChannelForged,
    /// The pair's coordination endpoint registered, so path attempts can begin.
    CoordinationRegistered,
    /// The coordination endpoint failed or timed out: no path attempts, the server relay stays.
    CoordinationFailed,
    /// The channel went to the application (the agent's kernel).
    ChannelReleased,
    /// The agent took the channel: messages to the peer have somewhere to go.
    ChannelTaken,
}

impl fmt::Display for ConnectStage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(self, f)
    }
}

/// Records that the connect from `this_cid` to `peer_cid` reached `stage`.
pub fn reached(this_cid: u64, peer_cid: u64, stage: ConnectStage) {
    log::info!(target: PEER_CONNECT_TARGET, "{}", line(this_cid, peer_cid, stage));
}

/// The line [`reached`] writes.
pub fn line(this_cid: u64, peer_cid: u64, stage: ConnectStage) -> String {
    format!("[peer-connect] {this_cid} -> {peer_cid}: {stage}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stage_line_names_both_ends_and_the_stage_behind_the_marker() {
        assert_eq!(
            line(7, 9, ConnectStage::KexStage1Received),
            "[peer-connect] 7 -> 9: KexStage1Received"
        );
    }

    #[test]
    fn the_target_sits_beneath_the_shipped_filters_target() {
        assert!(PEER_CONNECT_TARGET.starts_with("citadel::"));
    }
}
