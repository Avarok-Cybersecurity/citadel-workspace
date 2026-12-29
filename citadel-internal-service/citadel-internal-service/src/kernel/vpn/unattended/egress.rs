//! Where an unattended exit's clients' packets leave: the port the binary passes in
//! [`super::UnattendedVpn`]. The shipped one is the machine's own, [`MachineExit`]: a gateway
//! device and an nftables egress, on Linux only.

use citadel_sdk::vpn::citadel_vpn::Audience;
use citadel_sdk::vpn::{
    ClientStream, Ended, HealingSink, HealingSource, Lease, Recording, SharedSink, VpnPacketSink,
    VpnPacketSource,
};
use futures::future::BoxFuture;
use futures::stream::BoxStream;

use crate::kernel::vpn::startup::ExitRole;
use crate::kernel::vpn::tap_udp::LentSource;

/// One peer's VPN ends as the exit serves them.
pub type ExitClient = ClientStream<
    Lease<HealingSource<LentSource<VpnPacketSource>, VpnPacketSink, ()>>,
    SharedSink<HealingSink<VpnPacketSink>>,
>;

/// An egress made ready: serves the clients to the audience, recording as told, until it ends.
pub type ReadyExit = Box<
    dyn FnOnce(
            Audience,
            Recording,
            BoxStream<'static, ExitClient>,
        ) -> BoxFuture<'static, std::io::Result<Ended>>
        + Send,
>;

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
        /// How often the forwarding switches the exit set are checked.
        const FORWARDING_CHECK: std::time::Duration = std::time::Duration::from_secs(5);
        let port = citadel_sdk::vpn::os::NftEgress::new(exit.nft.clone())
            .map_err(|why| format!("{}: {why}", exit.nft.display()))?;
        let exit = exit.clone();
        let own = citadel_sdk::vpn::ThisMachine {
            seen_as: std::sync::Arc::new(Vec::new),
        };
        Ok(Box::new(move |audience, recording, clients| {
            let setup = exit.setup(audience, FORWARDING_CHECK, recording, Box::new(own));
            Box::pin(citadel_sdk::vpn::serve_exit(setup, port, clients))
        }))
    }
}

/// Its egress is nftables; the binary refuses an exit's file elsewhere.
#[cfg(not(target_os = "linux"))]
impl ExitEgress for MachineExit {
    fn ready(&self, _exit: &ExitRole) -> Result<ReadyExit, String> {
        Err("an exit runs on Linux only".into())
    }
}
