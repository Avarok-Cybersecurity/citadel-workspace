//! Whom this account asks its workspace server to confirm it to (docs/plans/vpn/07 §7.10): the
//! computer its tunnel goes through, from before that computer is dialled until the tunnel is
//! off, has stopped or goes through another. Signing out withdraws it with the session's goodbye
//! (requests/peer/disconnect.rs).

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::{VpnRetryReason, VpnState};
use citadel_sdk::prelude::Ratchet;
use std::collections::BTreeSet;
use tokio::sync::watch;

use super::other_end::OtherEnd;
use super::tunnel::ask::TunnelStatus;
use crate::kernel::CitadelWorkspaceService;

/// Asks for account `cid` to be confirmed to `server` and to no other; with `None`, to none. The
/// workspace's own knows its members itself.
pub(crate) fn ask<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    server: Option<u64>,
) {
    let peer = server.and_then(|server| OtherEnd::of(server).peer());
    let wanted: BTreeSet<u64> = peer.into_iter().collect();
    if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
        if conn.hellos.says().confirm_me_to != wanted {
            conn.hellos.confirm_me_to(wanted);
        }
    }
}

/// What a tunnel in `status`, turned `off` or not, has its account ask.
#[derive(Debug, PartialEq, Eq)]
enum Asks {
    For(Option<u64>),
    /// The server could not check this account: the workspace server is asked again, as it lets
    /// an ask over one of its limits go.
    Again(u64),
}

fn asks(status: &TunnelStatus, off: bool) -> Asks {
    match (&status.state, status.server.filter(|_| !off)) {
        (VpnState::Reconnecting { because, .. }, Some(server))
            if *because == Some(VpnRetryReason::CouldNotCheck) =>
        {
            Asks::Again(server)
        }
        (_, server) => Asks::For(server),
    }
}

/// Asks for whichever server account `cid`'s tunnel goes through, for as long as it runs.
#[cfg_attr(not(unix), allow(dead_code))]
pub(crate) async fn follow<T: IOInterface + Sync, R: Ratchet>(
    this: CitadelWorkspaceService<T, R>,
    cid: u64,
    mut status: watch::Receiver<TunnelStatus>,
) {
    while status.changed().await.is_ok() {
        let now = status.borrow_and_update().clone();
        let off = {
            let tunnels = this.vpn_tunnels.lock();
            tunnels.get(&cid).is_some_and(|t| !t.settings.enabled)
        };
        match asks(&now, off) {
            Asks::For(server) => ask(&this, cid, server),
            Asks::Again(server) => {
                ask(&this, cid, Some(server));
                let _asked = super::standings::ask_anew(&this, cid);
            }
        }
    }
    ask(&this, cid, None);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tunnel(state: VpnState, server: Option<u64>) -> TunnelStatus {
        TunnelStatus {
            state,
            server,
            resolvers: vec![],
            live: None,
            blocking: None,
            kept: None,
        }
    }

    fn retrying(because: VpnRetryReason) -> TunnelStatus {
        let state = VpnState::Reconnecting {
            attempt: 1,
            next_try_ms: 1000,
            because: Some(because),
        };
        tunnel(state, Some(7))
    }

    #[test]
    fn a_tunnel_asks_for_its_server_until_it_is_off_or_over() {
        let up = tunnel(VpnState::Connected, Some(7));
        assert_eq!(asks(&up, false), Asks::For(Some(7)));
        assert_eq!(asks(&up, true), Asks::For(None), "turned off");
        let over = tunnel(VpnState::Off, None);
        assert_eq!(asks(&over, false), Asks::For(None));
        let away = retrying(VpnRetryReason::ServerAway);
        assert_eq!(asks(&away, false), Asks::For(Some(7)));
    }

    #[test]
    fn a_server_that_could_not_check_has_the_account_ask_again() {
        let late = retrying(VpnRetryReason::CouldNotCheck);
        assert_eq!(asks(&late, false), Asks::Again(7));
        assert_eq!(asks(&late, true), Asks::For(None));
    }
}
