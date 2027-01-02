//! Where an exit's clients' packets leave: the port a host's exit is started with. The shipped
//! one is the machine's own, [`MachineExit`]: a gateway device and an nftables egress, on Linux
//! only.

use super::exit_config::ExitRole;
use super::host::ExitClient;
use super::machine_networks::MachineNetworks;
use super::open_tunnels::OpenTunnels;
use super::records::Recording;
use super::Ended;
use citadel_vpn::ServerOffer;
use futures::future::BoxFuture;
use futures::stream::BoxStream;
use std::io;

/// What a ready egress is run with. No field has a default.
pub struct ExitRun {
    /// What is offered, and each change of whether those who follow it are recorded.
    pub offer: ServerOffer,
    pub records_by_default: BoxStream<'static, bool>,
    pub clients: BoxStream<'static, ExitClient>,
    /// Told of each client's tunnel, as the exit answers its asks.
    pub open: OpenTunnels,
    pub recording: Recording,
    /// The networks the machine stands in.
    pub own: Box<dyn MachineNetworks>,
}

/// An egress made ready: serves the clients until it ends. Dropping what it returns ends it.
pub type ReadyExit = Box<dyn FnOnce(ExitRun) -> BoxFuture<'static, io::Result<Ended>> + Send>;

/// Where an exit's traffic leaves.
pub trait ExitEgress: Send + Sync {
    /// Ready to serve `exit`, or why it cannot be: asked before the exit is offered to anyone.
    fn ready(&self, exit: &ExitRole) -> Result<ReadyExit, String>;
}

/// The machine's own device and nftables egress, every change put back as it ends.
pub struct MachineExit;

#[cfg(target_os = "linux")]
impl ExitEgress for MachineExit {
    fn ready(&self, exit: &ExitRole) -> Result<ReadyExit, String> {
        let ends = exit.machine.clone();
        let ends = ends.ok_or("the exit names no device and no uplink of this machine")?;
        let port = citadel_tun::NftEgress::new(ends.nft.clone())
            .map_err(|why| format!("`nft` {}: {why}", ends.nft.display()))?;
        let exit = exit.clone();
        Ok(Box::new(move |run| {
            let (setup, clients) = exit.setup(run);
            Box::pin(super::serve_exit(setup, ends, port, clients))
        }))
    }
}

/// Its egress is nftables; a host refuses an exit's settings elsewhere.
#[cfg(not(target_os = "linux"))]
impl ExitEgress for MachineExit {
    fn ready(&self, _exit: &ExitRole) -> Result<ReadyExit, String> {
        Err("an exit runs on Linux only".into())
    }
}
