//! The device a client's privileged helper opens and hands to the agent (06 §6.1, §6.2): plain
//! (no packet-information header, no offload), at the VPN's MTU, up, with no address: the helper
//! adds addresses and routes itself, each journalled. The agent adopts a second descriptor of it
//! (`DeviceSource::Adopt`); the device lives until both are closed.

use std::io;
use std::os::fd::{AsFd, OwnedFd};
use tun_rs::{DeviceBuilder, SyncDevice};

use crate::config::{check_name, Platform, MIN_MTU};

/// The Linux client device's name: one per machine (12.2, "Two accounts want the tunnel").
pub const LINUX_CLIENT_DEVICE: &str = "citvpn0";

/// An open client device, held by the helper.
pub struct HelperDevice {
    dev: SyncDevice,
    name: String,
}

impl HelperDevice {
    /// Opens the device: `citvpn0` on Linux, the next free `utunN` on macOS.
    pub fn open(mtu: u16) -> io::Result<Self> {
        if mtu < MIN_MTU {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "MTU below 1280",
            ));
        }
        let mut b = DeviceBuilder::new().mtu(mtu).enable(true);
        if cfg!(target_os = "linux") {
            b = b.name(LINUX_CLIENT_DEVICE);
        }
        Self::build(b)
    }

    /// Opens an exit's gateway device, named `name`, with its one IPv4 `address`: up with it, so
    /// it has no moment without.
    #[cfg(target_os = "linux")]
    pub fn open_exit(name: &str, mtu: u16, address: &citadel_vpn::IfAddr) -> io::Result<Self> {
        let std::net::IpAddr::V4(v4) = address.addr() else {
            let why = "an exit's device takes an IPv4 address";
            return Err(io::Error::new(io::ErrorKind::InvalidInput, why));
        };
        let b = DeviceBuilder::new().name(name).mtu(mtu).enable(true);
        Self::build(b.ipv4(v4, address.prefix(), None))
    }

    #[cfg_attr(not(target_os = "linux"), allow(unused_mut))]
    fn build(mut b: DeviceBuilder) -> io::Result<Self> {
        #[cfg(target_os = "linux")]
        {
            b = b.offload(false);
        }
        let dev = b.build_sync()?;
        let name = dev.name()?;
        check_name(&name, Platform::CURRENT)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, format!("{e:?}")))?;
        Ok(Self { dev, name })
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    /// A second descriptor of the device, for the agent.
    pub fn handover(&self) -> io::Result<OwnedFd> {
        self.dev.as_fd().try_clone_to_owned()
    }
}

impl std::fmt::Debug for HelperDevice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HelperDevice")
            .field("name", &self.name)
            .finish()
    }
}
