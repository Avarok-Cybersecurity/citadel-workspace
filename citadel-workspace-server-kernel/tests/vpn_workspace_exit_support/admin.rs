//! The workspace's admin as a session the test drives: the first to connect, so the admin.

use crate::vpn_members::{candidates_until, hello, member, policy_answer, set_role, stay, WITHIN};
use citadel_sdk::citadel_negotiation::VpnRoles;
use citadel_workspace_types::workspace_vpn::{
    VpnAdvertisePolicy, VpnServerCandidate, VpnServerRecords, WorkspaceVpnRequest as Req,
};
use std::net::SocketAddr;
use tokio::sync::{mpsc, oneshot};
use tokio::time::timeout;

/// What the test asks of the admin's session.
pub enum Ask {
    Advertise(u64),
    Role(&'static str, &'static str),
    /// The workspace's setting for connection records.
    Records(bool),
    /// Waits until this server says that it keeps this by default.
    Keeps(u64, VpnServerRecords),
}

pub type Asks = mpsc::UnboundedSender<(Ask, oneshot::Sender<()>)>;

/// The admin's session: the first to connect, so the workspace's admin; it does what it is asked.
pub async fn admin(addr: SocketAddr, admin: &'static str) -> Asks {
    let (asks, mut asked) = mpsc::unbounded_channel::<(Ask, oneshot::Sender<()>)>();
    let (up_tx, up_rx) = oneshot::channel();
    member(
        addr,
        admin,
        hello(VpnRoles::OFF, None),
        move |_conn, _lane, mut tx, mut rx| async move {
            let _ = up_tx.send(());
            while let Some((ask, done)) = asked.recv().await {
                match ask {
                    Ask::Advertise(exit) => {
                        // Signed in, the exit has yet to say that it is one.
                        let is_one =
                            |rows: &[VpnServerCandidate]| rows.iter().any(|r| r.cid == exit);
                        candidates_until(&mut tx, &mut rx, is_one).await?;
                        let policy = VpnAdvertisePolicy {
                            advertised: vec![exit],
                            allow_citadel_relays: false,
                        };
                        policy_answer(&mut tx, &mut rx, Req::SetPolicy { policy }).await?;
                    }
                    Ask::Records(on) => {
                        let set = Req::SetRecordsDefault { on };
                        policy_answer(&mut tx, &mut rx, set).await?;
                    }
                    Ask::Keeps(exit, kept) => {
                        let is =
                            |r: &VpnServerCandidate| r.cid == exit && r.keeps.by_default == kept;
                        candidates_until(&mut tx, &mut rx, |rows| rows.iter().any(is)).await?;
                    }
                    Ask::Role(user, role) => set_role(&mut tx, &mut rx, user, role).await?,
                }
                let _ = done.send(());
            }
            stay().await
        },
    );
    timeout(WITHIN, up_rx)
        .await
        .expect("the admin connected")
        .expect("up");
    asks
}

pub async fn ask(asks: &Asks, ask: Ask) {
    let (done, answered) = oneshot::channel();
    asks.send((ask, done)).expect("the admin's session runs");
    timeout(WITHIN, answered)
        .await
        .expect("the admin was answered")
        .expect("done");
}
