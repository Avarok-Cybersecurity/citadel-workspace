//! A build without the `vpn` feature has no VPN channel on a volunteer's route
//! (docs/plans/vpn/09-build-flag.md §9.1): these types have no values, so no route holds one and
//! no VPN code is compiled; every VPN packet is dropped and counted (`VpnCarrierDrops`).

use super::VpnCarrierDrops;
use bytes::Bytes;
use citadel_io::tokio::sync::mpsc;
use citadel_io::NetworkError;
use std::task::{Context, Poll};

/// No route holds one.
pub(crate) enum VpnChannelEnd {}

impl VpnChannelEnd {
    pub(super) fn split(self) -> (VpnOut, mpsc::Receiver<Bytes>) {
        match self {}
    }
}

/// No sink holds one.
pub(super) enum VpnOut {}

impl VpnOut {
    pub(super) fn start(&mut self, _: Bytes, _: &VpnCarrierDrops) -> Result<(), NetworkError> {
        match *self {}
    }

    pub(super) fn poll_waiting(&mut self, _: &mut Context<'_>, _: &VpnCarrierDrops) -> Poll<()> {
        match *self {}
    }
}
