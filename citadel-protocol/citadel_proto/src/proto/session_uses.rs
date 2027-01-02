//! What a session's own connections are for, as whoever makes the program's sockets is told
//! (`citadel_io::egress`).

use super::session::CitadelSession;
use crate::proto::misc::platform_ops::PlatformOps;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::egress_use::Use;
use citadel_user::account_manager::AccountManager;
use citadel_user::client_account::ClientNetworkAccount;

impl<R: Ratchet, T: PlatformOps> CitadelSession<R, T> {
    /// Its link to its server: before it has an account, what a client dialled for.
    pub(crate) fn use_of_server(&self) -> Option<Use> {
        let account = self.session_cid.get().map(|cid| Use::Server { cid });
        account.or_else(|| self.link.dial().map(|dial| dial.server))
    }

    /// Its link to the member `peer_cid`, whatever that runs over.
    pub(crate) fn use_toward(&self, peer_cid: u64) -> Option<Use> {
        self.session_cid.get().map(|session_cid| Use::Peer {
            session_cid,
            peer_cid,
        })
    }
}

/// A dial of `account`'s server, or, for an account that joins, of the server it joins under
/// `username`: that name gives its CID.
pub(super) fn of_dial<R: Ratchet>(
    account: Option<&ClientNetworkAccount<R, R>>,
    accounts: &AccountManager<R, R>,
    username: &str,
) -> Use {
    let cid = match account {
        Some(account) => account.get_cid(),
        None => accounts
            .get_persistence_handler()
            .get_cid_by_username(username),
    };
    Use::Server { cid }
}
