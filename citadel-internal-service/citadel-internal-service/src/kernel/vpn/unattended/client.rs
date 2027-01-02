//! The unattended client: the exit its file names, reached, and the tunnel through it asked for
//! as a window would.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{Ratchet, SessionSecuritySettings};
use std::future::Future;

use super::again::Halt;
use super::route::Route;
use super::{choices, key, peers};
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::reconnect::policy::SERVER_RECONNECT;
use crate::kernel::requests::vpn_reading_now;
use crate::kernel::vpn::startup::ClientRole;
use crate::kernel::vpn::{confirm_me, consents, drive, ended, own_choice};
use crate::kernel::CitadelWorkspaceService;

/// The exit the account's own traffic is to go through.
pub(super) struct Using<'a> {
    client: &'a ClientRole,
    exit: u64,
    /// After a session the agent gave up.
    resuming: bool,
}

impl<'a> Using<'a> {
    /// `Err` when none of `everyone` on the server is the exit `client` names.
    pub(super) fn new(
        client: &'a ClientRole,
        everyone: &[(u64, String)],
        resuming: bool,
    ) -> Result<Self, String> {
        let exit = peers::cid_of(everyone, &client.exit)
            .ok_or_else(|| format!("the exit {:?} has no account on this server", client.exit))?;
        Ok(Self {
            client,
            exit,
            resuming,
        })
    }

    /// Reaches the exit, on a route of its own, and has the tunnel made. An account that is an
    /// exit too (`exits_too`) is kept running for its peers: it tries for as long as it takes.
    pub(super) async fn run<T: IOInterface + Sync, R: Ratchet>(
        &self,
        this: &CitadelWorkspaceService<T, R>,
        session: (u64, SessionSecuritySettings),
        exits_too: bool,
    ) -> Result<(), String> {
        let mut route = Route::beside(this, session.0)?;
        let mut attempt = 0u32;
        loop {
            let why = match self.make(this, session, &mut route).await {
                Err(why) if exits_too => why,
                made => return made,
            };
            let delay = SERVER_RECONNECT.delay_before(attempt);
            log::error!(target: "citadel", "[VPN] unattended: no tunnel is made: {why}; again in {delay:?}");
            tokio::time::sleep(delay).await;
            attempt = attempt.saturating_add(1);
        }
    }

    /// Asks for the tunnel, which then looks after itself, once its exit is reached.
    async fn make<T: IOInterface + Sync, R: Ratchet>(
        &self,
        this: &CitadelWorkspaceService<T, R>,
        (me, settings): (u64, SessionSecuritySettings),
        route: &mut Route<T, R>,
    ) -> Result<(), String> {
        let exit = self.exit;
        confirm_me::ask(this, me, Some(exit));
        peers::reach(route, me, exit, settings).await?;
        let reading = vpn_reading_now(this, me).await;
        if ended::turned_off(reading.ended) {
            log::info!(target: "citadel", "[VPN] unattended: no tunnel is made: VPN was turned off");
            own_choice::chose(this, me, None);
        } else if key::may_start(this, me, !self.resuming).await {
            self.says_what_may_be_kept(this, me).await?;
            let wanted = choices::client_settings(self.client, exit);
            drive::set(this, me, &wanted, Some(exit), reading.held).await;
            log::info!(target: "citadel", "[VPN] unattended: the tunnel through {exit} is asked for ({:?})", reading.support);
        }
        Ok(())
    }

    async fn says_what_may_be_kept<T: IOInterface + Sync, R: Ratchet>(
        &self,
        this: &CitadelWorkspaceService<T, R>,
        me: u64,
    ) -> Result<(), String> {
        let account = HostKv::account(this.host_io(), me);
        let _alone = this.vpn_block.consenting.lock().await;
        let saved = async {
            let saved = consents::load(&account).await?;
            let now = choices::client_records(saved, self.client, self.exit);
            consents::save(&account, &now).await
        };
        let unsaved = |why| format!("what the exit may keep is not saved: {why:?}");
        saved.await.map_err(unsaved)
    }
}

/// `follow` for as long as it runs, `makes` beside it: one that fails halts the run.
pub(super) async fn beside(
    follow: impl Future<Output = Halt>,
    makes: impl Future<Output = Result<(), String>>,
) -> Halt {
    tokio::pin!(follow);
    tokio::select! {
        halt = &mut follow => halt,
        made = makes => match made {
            Ok(()) => follow.await,
            Err(why) => Halt::NotNow(why),
        },
    }
}
