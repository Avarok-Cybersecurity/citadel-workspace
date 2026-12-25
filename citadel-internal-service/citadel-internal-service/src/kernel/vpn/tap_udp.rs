//! Where the taps meet the SDK: a UDP channel's VPN datagrams are taken as it arrives, and the
//! channel goes on to media unchanged.

use citadel_sdk::prelude::{Ratchet, UdpChannel};
use citadel_sdk::vpn::{get_vpn_packets, VpnPacketSink, VpnPacketSource};
use std::sync::Arc;
use tokio::sync::oneshot::{self, Receiver as OneshotReceiver};

use super::taps::Taps;

/// A session's taps, shared with the tasks that wait for offered channels.
pub(crate) type VpnTaps = Arc<parking_lot::Mutex<Taps<VpnPair>>>;

/// A connection's VPN datagrams as the pipelines take them.
pub(crate) type VpnPair = (VpnPacketSource, VpnPacketSink);

/// Takes `channel`'s VPN datagrams for `peer`'s tap. A channel whose were taken already gives
/// none and changes nothing.
pub(crate) fn tap_channel<R: Ratchet>(taps: &VpnTaps, peer: u64, channel: &mut UdpChannel<R>) {
    if let Some(pair) = get_vpn_packets(channel) {
        taps.lock().put(peer, pair);
    }
}

/// The offer media receives in place of `offered`: the same channel, its VPN datagrams taken
/// first. A withdrawn offer stays withdrawn; an offer media dropped drops the channel, as before.
pub(crate) fn tap_offer<R: Ratchet>(
    taps: &VpnTaps,
    peer: u64,
    offered: OneshotReceiver<UdpChannel<R>>,
) -> OneshotReceiver<UdpChannel<R>> {
    let (tx, rx) = oneshot::channel();
    let taps = taps.clone();
    crate::rt::spawn(async move {
        if let Ok(mut channel) = offered.await {
            tap_channel(&taps, peer, &mut channel);
            let _withdrawn = tx.send(channel);
        }
    });
    rx
}
