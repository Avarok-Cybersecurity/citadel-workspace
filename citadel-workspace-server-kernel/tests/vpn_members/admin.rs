//! The admin who advertises one exit to the workspace.
#![allow(dead_code)]

use super::{candidates_until, hello, member, policy_answer, stay, WITHIN};
use citadel_sdk::citadel_negotiation::VpnRoles;
use citadel_workspace_types::workspace_vpn::{VpnAdvertisePolicy, WorkspaceVpnRequest as Req};
use std::error::Error;
use std::net::SocketAddr;
use tokio::sync::oneshot;

/// `admin`, the first to connect and so the server's admin, advertising `exit` as soon as it is
/// a candidate. Returns once the admin is signed in; the receiver hears when the choice is made.
pub(crate) async fn advertising(
    addr: SocketAddr,
    admin: &'static str,
    exit: u64,
) -> Result<oneshot::Receiver<()>, Box<dyn Error>> {
    let (in_tx, signed_in) = oneshot::channel();
    let (chosen_tx, chosen) = oneshot::channel();
    member(
        addr,
        admin,
        hello(VpnRoles::OFF, None),
        move |_conn, _lane, mut tx, mut rx| async move {
            let _ = in_tx.send(());
            candidates_until(&mut tx, &mut rx, |rows| {
                rows.iter().any(|row| row.cid == exit)
            })
            .await?;
            let policy = VpnAdvertisePolicy {
                advertised: vec![exit],
                allow_citadel_relays: false,
            };
            policy_answer(&mut tx, &mut rx, Req::SetPolicy { policy }).await?;
            let _ = chosen_tx.send(());
            stay().await
        },
    );
    tokio::time::timeout(WITHIN, signed_in).await??;
    Ok(chosen)
}
