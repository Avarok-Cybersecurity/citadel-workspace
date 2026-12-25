//! The self-hosted workspace server as a VPN exit (docs/plans/vpn/07 §7.8, §7.10): whom it
//! serves. A member's VPN ends are admitted with whether it holds `UseVpn` now, read when its
//! stream is built; the exit refuses the asks of anyone else (`NotForYou`). A command that can
//! change who holds `UseVpn` has every connected member read again: one who lost it is ended at
//! once, told `NotForYou`, and one who gained it is joined again from the same ends. Both are the
//! SDK's one registry ([`ExitClients`]).

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::workspace_vpn::issuer::holds_use_vpn;
use citadel_logging::warn;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::{CloseReason, ServerOffer};
use citadel_sdk::vpn::{Admitted, Budget, ClientStream, ExitClients, PacketSink, PacketSource};
use citadel_sdk::vpn::{Lease, SharedSink};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use parking_lot::Mutex;
use std::sync::Arc;

mod link;
pub use link::{connected, ExitLink};
#[cfg(target_os = "linux")]
mod start;
#[cfg(target_os = "linux")]
pub use start::start;

/// A member's VPN source, as the exit holds it.
pub type ExitSource = Box<dyn PacketSource>;

/// A member's VPN sink: anything that sends frames and says its budget.
pub trait ExitSink: PacketSink + Budget {}
impl<T: PacketSink + Budget> ExitSink for T {}

/// One join of a member, as the exit's `exec` takes it.
pub type ExitClient = ClientStream<Lease<ExitSource>, SharedSink<Box<dyn ExitSink>>>;

/// Held for as long as the member's connection lasts: dropping it forgets the member.
pub type ExitAdmitted = Admitted<ExitSource, Box<dyn ExitSink>, String>;

/// The exit's clients and, while it serves, its offer; shared by every clone of the kernel.
#[derive(Clone, Default)]
pub struct ServerExit {
    clients: ExitClients<ExitSource, Box<dyn ExitSink>, String>,
    offer: Arc<Mutex<Option<ServerOffer>>>,
    /// Where admitted members go to the running exit; `None` when it serves nobody.
    serving: Arc<Mutex<Option<UnboundedSender<ExitClient>>>>,
}

impl ServerExit {
    /// What the server offers as an exit now; `None` when it serves nobody.
    pub fn offer(&self) -> Option<ServerOffer> {
        self.offer.lock().clone()
    }

    fn serving(&self) -> Option<UnboundedSender<ExitClient>> {
        self.serving.lock().clone()
    }

    /// Stops serving: members who connect from now on are not offered the exit.
    pub fn stop(&self) {
        *self.serving.lock() = None;
        *self.offer.lock() = None;
    }

    /// Starts serving as `offer`: members who connect from now on join, and the clients the
    /// running exit takes come out of the receiver.
    pub fn serve(&self, offer: ServerOffer) -> UnboundedReceiver<ExitClient> {
        let (joins, clients) = unbounded();
        *self.serving.lock() = Some(joins);
        *self.offer.lock() = Some(offer);
        clients
    }
}

/// Admits member `user_id`'s VPN ends on session `cid`, in the audience only while it holds
/// `UseVpn`. A permission that cannot be read admits it outside the audience.
pub async fn admit<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
    user_id: &str,
    source: ExitSource,
    sink: Box<dyn ExitSink>,
) -> (ExitClient, ExitAdmitted) {
    let in_audience = holds_use_vpn(kernel, user_id).await.unwrap_or_else(|err| {
        warn!(target: "citadel", "[WorkspaceVpn] UseVpn of {user_id} unreadable; the exit refuses it: {err}");
        false
    });
    kernel
        .vpn_exit()
        .clients
        .admit(cid, user_id.to_string(), in_audience, source, sink)
}

/// Reads `UseVpn` again for every member connected to the exit: ends each served one that lost
/// it, and joins again each outside one that gained it. A member whose permission cannot be read
/// now stays as it is until a read answers.
pub async fn recheck<R: Ratchet + Send + Sync + 'static>(kernel: &AsyncWorkspaceServerKernel<R>) {
    let exit = kernel.vpn_exit();
    let clients = &exit.clients;
    for (cid, user_id) in clients.audience() {
        match holds_use_vpn(kernel, &user_id).await {
            Ok(true) => {}
            Ok(false) => {
                let _ = clients.end(cid, CloseReason::NotForYou).await;
            }
            Err(err) => {
                warn!(target: "citadel", "[WorkspaceVpn] UseVpn of {user_id} unreadable; its stream stays: {err}")
            }
        }
    }
    let Some(serving) = exit.serving() else {
        return;
    };
    for (cid, user_id) in clients.outside() {
        if !matches!(holds_use_vpn(kernel, &user_id).await, Ok(true)) {
            continue;
        }
        if let Some(client) = clients.readmit(cid) {
            if serving.unbounded_send(client).is_err() {
                return;
            }
        }
    }
}

/// [`recheck`], off the request's path.
pub fn recheck_soon<R: Ratchet + Send + Sync + 'static>(kernel: &AsyncWorkspaceServerKernel<R>) {
    let kernel = kernel.clone();
    drop(crate::platform::spawn(
        async move { recheck(&kernel).await },
    ));
}
