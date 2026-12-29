//! The machine and the file of an exit, as [`crate::lender::Lender`] needs them.

use std::io;

use citadel_tun::EgressPort;
use citadel_vpn::IfAddr;

use crate::core::route::Row;
use crate::ports::Opened;

pub trait ShareMachine {
    type Handover;
    type Port: EgressPort;

    /// The firewall, the switches and the exit's routes.
    fn port(&mut self) -> &mut Self::Port;
    /// The device of the default IPv4 route.
    fn uplink(&mut self) -> io::Result<Option<String>>;
    /// The machine's routes, the default ones left out.
    fn rows(&mut self) -> io::Result<Vec<Row>>;
    /// The machine's firewall drops what is forwarded, whatever another table says.
    fn forwarding_forbidden(&mut self) -> io::Result<bool>;
    /// Opens the exit's device, up, with its address.
    fn open_exit(&mut self, mtu: u16, address: &IfAddr) -> io::Result<Opened<Self::Handover>>;
    /// Removes the device, whoever still has it open; done where it is gone already.
    fn delete_exit(&mut self) -> io::Result<()>;
}

/// The exit's own file, beside the client's journal and never in it.
pub trait ShareStore {
    fn load(&mut self) -> io::Result<Option<Vec<u8>>>;
    fn save(&mut self, bytes: &[u8]) -> io::Result<()>;
    fn clear(&mut self) -> io::Result<()>;
}
