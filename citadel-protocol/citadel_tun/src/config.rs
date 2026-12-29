//! What `get_from_os()` is asked for (docs/plans/vpn/05-os-packets.md): how the device is obtained,
//! its MTU, the I/O profile and offload. Every field is required; there is no default device, name,
//! MTU or profile. The provisional per-node defaults are a function the caller writes down
//! explicitly at first run (05 §5.2), never something applied behind its back.
//!
//! [`driver`] is the one pure decision of this crate: which I/O loop a configuration gets, or why
//! it cannot have one.

use citadel_vpn::IfAddr;

/// The IPv6 minimum link MTU, and the VPN device's MTU (citadel_vpn::VPN_MTU).
pub const MIN_MTU: u16 = citadel_vpn::VPN_MTU;

/// How the device is obtained.
#[derive(Debug)]
pub enum DeviceSource {
    /// A descriptor the privileged helper opened and passed over (macOS, Linux, a phone's tunnel
    /// later). Ownership moves here: the device closes it.
    #[cfg(unix)]
    Adopt(std::os::fd::OwnedFd),
    /// Open the device here: for a process that is itself privileged, such as an exit running as a
    /// system service.
    Open(OpenDevice),
}

/// A device this process opens by name.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OpenDevice {
    /// The interface name: on Linux 1 to 15 of `[a-z0-9]` (it is written into the exit's ruleset),
    /// on macOS `utunN`.
    pub name: String,
    pub setup: Setup,
}

/// What opening the device does besides attaching to it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Setup {
    /// Create the device, set its MTU and these addresses, and bring it up: needs CAP_NET_ADMIN
    /// (or root on macOS). On an exit, the addresses are the gateway's own ends
    /// ([`crate::gateway_addresses`]); their prefixes route the whole pool to the device.
    Configure { addresses: Vec<IfAddr> },
    /// Attach to a persistent device the privileged helper created and gave to this process's
    /// user, with its address, MTU and state already set: no capability needed, and the attaching
    /// call chooses offload (07 §7.8). Linux exits only; clients adopt a descriptor instead.
    Attach,
}

/// The I/O profile (05 §5.2). Nothing above `get_from_os()` can tell which one runs.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum Performance {
    /// tun-rs's async device on the runtime the process already has.
    Balanced,
    /// tun-rs's sync device driven by two dedicated threads.
    MaxThroughput,
}

/// Linux's TSO/GSO and GRO (05 §5.3).
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum Offload {
    Off,
    On,
}

/// The whole request.
#[derive(Debug)]
pub struct OsPackets {
    pub device: DeviceSource,
    pub mtu: u16,
    pub profile: Performance,
    pub offload: Offload,
}

/// Which kind of node a first run writes the defaults for (05 §5.2's table).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum NodeKind {
    /// A client on macOS, Windows or Linux.
    Client,
    /// A Linux node whose role is `server`.
    LinuxExit,
}

/// The provisional defaults (05 §5.2), for the first run to WRITE into settings or the start-up
/// file. Phase 0's benchmarks (14 §14.5) replace them.
pub const fn provisional_defaults(kind: NodeKind) -> (Performance, Offload) {
    match kind {
        NodeKind::Client => (Performance::Balanced, Offload::Off),
        NodeKind::LinuxExit => (Performance::MaxThroughput, Offload::On),
    }
}

/// The platform a configuration is judged for.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Platform {
    Linux,
    /// macOS, Windows, the BSDs: one packet per call, no offload.
    Other,
}

impl Platform {
    pub const CURRENT: Platform = if cfg!(target_os = "linux") {
        Platform::Linux
    } else {
        Platform::Other
    };
}

/// The I/O loop a configuration runs.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Driver {
    pub profile: Performance,
    /// The device is opened with a virtio header and moved in batches (recv_multiple and
    /// send_multiple with a GRO table).
    pub offload: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ConfigError {
    /// Below the IPv6 minimum.
    Mtu(u16),
    /// Offload exists only on Linux.
    OffloadUnsupported,
    /// tun-rs adopts a Linux descriptor only without the virtio header, so an adopted device
    /// cannot offload: open it here instead.
    OffloadNeedsOpenedDevice,
    /// An opened device needs a name a firewall rule can name.
    DeviceName(String),
    /// Attaching to a persistent device the helper made is a Linux exit's path only.
    AttachNeedsLinux,
}

/// How a device was obtained, as far as [`driver`] cares.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Obtained {
    Adopted,
    Configured,
    Attached,
}

fn name_ok(name: &str, platform: Platform) -> bool {
    let len_ok = (1..=15).contains(&name.len());
    let chars_ok = name
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    let platform_ok = platform == Platform::Linux || name.starts_with("utun");
    len_ok && chars_ok && platform_ok
}

/// The checks every configuration passes before any device is touched.
pub fn check_name(name: &str, platform: Platform) -> Result<(), ConfigError> {
    name_ok(name, platform)
        .then_some(())
        .ok_or_else(|| ConfigError::DeviceName(name.to_string()))
}

/// The I/O loop for a configuration, or the reason it cannot run.
pub fn driver(
    mtu: u16,
    profile: Performance,
    offload: Offload,
    obtained: Obtained,
    platform: Platform,
) -> Result<Driver, ConfigError> {
    if mtu < MIN_MTU {
        return Err(ConfigError::Mtu(mtu));
    }
    if obtained == Obtained::Attached && platform != Platform::Linux {
        return Err(ConfigError::AttachNeedsLinux);
    }
    let offload = match (offload, platform, obtained) {
        (Offload::Off, _, _) => false,
        (Offload::On, Platform::Other, _) => return Err(ConfigError::OffloadUnsupported),
        (Offload::On, Platform::Linux, Obtained::Adopted) => {
            return Err(ConfigError::OffloadNeedsOpenedDevice)
        }
        (Offload::On, Platform::Linux, Obtained::Configured | Obtained::Attached) => true,
    };
    Ok(Driver { profile, offload })
}
