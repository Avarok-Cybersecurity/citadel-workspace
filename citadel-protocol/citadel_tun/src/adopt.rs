//! The crate's only unsafe code: adopting a descriptor the privileged helper opened (06 §6.1).
#![allow(unsafe_code)]

use std::io;
use std::os::fd::{IntoRawFd, OwnedFd};
use tun_rs::SyncDevice;

/// Takes ownership of a TUN descriptor. tun-rs closes it when the device drops, even when this
/// fails.
pub(crate) fn adopt(fd: OwnedFd) -> io::Result<SyncDevice> {
    let raw = fd.into_raw_fd();
    // SAFETY: `raw` came out of an `OwnedFd`, so it is open and owned by nobody else;
    // `into_raw_fd` gave up that ownership and `from_fd` takes it over, closing the descriptor on
    // every path. It must be a TUN device opened with IFF_NO_PI and without IFF_VNET_HDR: that is
    // the helper's contract (05 §5.3), and tun-rs checks the flags it can read on Linux before
    // using the descriptor.
    unsafe { SyncDevice::from_fd(raw) }
}
