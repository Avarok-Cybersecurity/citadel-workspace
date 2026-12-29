//! `get_from_os()` (docs/plans/vpn/05-os-packets.md): obtains the device, picks its I/O loop and
//! returns the two ends with the guard that closes it.

use std::io;
use std::net::IpAddr;
use std::sync::Arc;
use tun_rs::{AsyncDevice, DeviceBuilder, SyncDevice};

use crate::config::*;
use crate::ends::{OsPacketSink, OsPacketSource, SinkKind, SourceKind};
use crate::guard::OsGuard;
use crate::stop::Stop;

fn invalid(e: ConfigError) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, format!("{e:?}"))
}

/// The OS's packets as a [`citadel_vpn::PacketSource`] and [`citadel_vpn::PacketSink`], and the
/// guard that closes the device when dropped.
pub fn get_from_os(config: OsPackets) -> io::Result<(OsPacketSource, OsPacketSink, OsGuard)> {
    let obtained = match &config.device {
        #[cfg(unix)]
        DeviceSource::Adopt(_) => Obtained::Adopted,
        DeviceSource::Open(OpenDevice {
            setup: Setup::Configure { .. },
            ..
        }) => Obtained::Configured,
        DeviceSource::Open(OpenDevice {
            setup: Setup::Attach,
            ..
        }) => Obtained::Attached,
    };
    let platform = Platform::CURRENT;
    let drv = driver(
        config.mtu,
        config.profile,
        config.offload,
        obtained,
        platform,
    )
    .map_err(invalid)?;
    let dev = match config.device {
        #[cfg(unix)]
        DeviceSource::Adopt(fd) => crate::adopt::adopt(fd)?,
        DeviceSource::Open(open) => open_device(&open, config.mtu, drv.offload, platform)?,
    };
    let mtu = usize::from(config.mtu);
    // A plain read's buffer also holds the 4-byte family header macOS puts in front of a packet.
    let read = mtu + tun_rs::PACKET_INFORMATION_LENGTH;
    let mut guard = OsGuard::new();
    let (source, sink) = match drv.profile {
        Performance::Balanced => {
            let dev = Arc::new(AsyncDevice::new(dev)?);
            let stop = Stop::new();
            let ends = balanced(dev, read, mtu, drv.offload, stop.clone());
            guard.push("device", move || {
                stop.stop();
                Ok(())
            });
            ends
        }
        Performance::MaxThroughput => {
            let (source, sink, threads) =
                crate::threads::spawn(dev, if drv.offload { mtu } else { read }, drv.offload)?;
            guard.push("device", move || threads.stop());
            (SourceKind::Threads(source), SinkKind::Threads(sink))
        }
    };
    Ok((OsPacketSource(source), OsPacketSink(sink), guard))
}

fn balanced(
    dev: Arc<AsyncDevice>,
    read: usize,
    mtu: usize,
    offload: bool,
    stop: Arc<Stop>,
) -> (SourceKind, SinkKind) {
    #[cfg(target_os = "linux")]
    if offload {
        use crate::balanced_offload::{OffloadSink, OffloadSource};
        return (
            SourceKind::AsyncOffload(OffloadSource::new(dev.clone(), mtu, stop.clone())),
            SinkKind::AsyncOffload(OffloadSink::new(dev, stop)),
        );
    }
    let _ = (mtu, offload);
    use crate::balanced::{AsyncSink, AsyncSource};
    (
        SourceKind::Async(AsyncSource::new(dev.clone(), read, stop.clone())),
        SinkKind::Async(AsyncSink::new(dev, stop)),
    )
}

fn open_device(
    open: &OpenDevice,
    mtu: u16,
    offload: bool,
    platform: Platform,
) -> io::Result<SyncDevice> {
    check_name(&open.name, platform).map_err(invalid)?;
    let mut b = DeviceBuilder::new().name(open.name.clone());
    match &open.setup {
        Setup::Configure { addresses } => {
            let v4: Vec<_> = addresses.iter().filter(|n| n.addr().is_ipv4()).collect();
            if v4.len() > 1 {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "at most one IPv4 address",
                ));
            }
            b = b.mtu(mtu).enable(true);
            for net in addresses {
                b = match net.addr() {
                    IpAddr::V4(a) => b.ipv4(a, net.prefix(), None),
                    IpAddr::V6(a) => b.ipv6(a, net.prefix()),
                };
            }
        }
        // The helper set the address, MTU and state: setting any of them needs the capability.
        Setup::Attach => b = b.inherit_enable_state(),
    }
    #[cfg(target_os = "linux")]
    {
        b = b.offload(offload);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = offload;
    b.build_sync()
}
