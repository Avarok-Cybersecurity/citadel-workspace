//! The Linux machine an exit is set up on: the device through citadel_tun, the firewall, the
//! switches and the exit's routes through its [`NftEgress`], as a root process's own exit has them.

use std::io;
use std::os::fd::OwnedFd;

use citadel_tun::{HelperDevice, NftEgress};
use citadel_vpn::IfAddr;

use crate::core::route::Row;
use crate::core::share::{forwarding_forbidden, EXIT_DEVICE};
use crate::os::parse::ip_default;
use crate::os::parse_routes::ip_rows;
use crate::os::tool::Tool;
use crate::ports::Opened;
use crate::share_ports::ShareMachine;

pub struct LinuxShare {
    ip: Tool,
    nft: Tool,
    port: NftEgress,
    device: Option<HelperDevice>,
}

impl LinuxShare {
    pub fn new() -> io::Result<Self> {
        let nft = Tool::find(&["/usr/sbin/nft", "/sbin/nft", "/usr/bin/nft"])?;
        Ok(Self {
            ip: Tool::find(&["/usr/sbin/ip", "/sbin/ip", "/usr/bin/ip", "/bin/ip"])?,
            port: NftEgress::new(nft.path().to_owned())?,
            nft,
            device: None,
        })
    }
}

impl ShareMachine for LinuxShare {
    type Handover = OwnedFd;
    type Port = NftEgress;

    fn port(&mut self) -> &mut NftEgress {
        &mut self.port
    }

    fn uplink(&mut self) -> io::Result<Option<String>> {
        let shown = self.ip.ok(&["-4", "route", "show", "default"], None)?;
        Ok(ip_default(&shown.stdout).map(|hop| hop.dev))
    }

    fn rows(&mut self) -> io::Result<Vec<Row>> {
        let mut rows = Vec::new();
        for family in ["-4", "-6"] {
            let shown = self.ip.ok(&[family, "route", "show"], None)?;
            rows.extend(ip_rows(&shown.stdout));
        }
        Ok(rows)
    }

    fn forwarding_forbidden(&mut self) -> io::Result<bool> {
        let shown = self.nft.ok(&["list", "chains"], None)?;
        Ok(forwarding_forbidden(&shown.stdout))
    }

    fn open_exit(&mut self, mtu: u16, address: &IfAddr) -> io::Result<Opened<OwnedFd>> {
        let device = HelperDevice::open_exit(EXIT_DEVICE, mtu, address)?;
        let opened = Opened {
            name: device.name().to_owned(),
            handover: device.handover()?,
        };
        self.device = Some(device);
        Ok(opened)
    }

    fn delete_exit(&mut self) -> io::Result<()> {
        self.device = None;
        let args = ["link", "delete", "dev", EXIT_DEVICE];
        let gone = ["Cannot find device"];
        self.ip.or_absent(&args, None, &gone).map(drop)
    }
}
