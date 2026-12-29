//! An exit on the device the helper opened, with the egress it keeps.

use std::io;
use std::os::fd::OwnedFd;
use std::path::PathBuf;
use std::time::Duration;

use citadel_sdk::vpn::citadel_vpn::{ExitRules, OwnNetworks, VPN_MTU};
use citadel_sdk::vpn::exit_config::ExitRole;
use citadel_sdk::vpn::os::adopt_exit;
use citadel_sdk::vpn::{serve_held, Ended, ExitEgress, ExitHold, MachineNetworks, ReadyExit};
use citadel_vpn_helper_client::{CannotShare, ShareOn, Shared, SharedEnd};
use futures::future::BoxFuture;
use parking_lot::Mutex;

/// How long the helper may take over one answer.
pub(super) const WITHIN: Duration = Duration::from_secs(10);

/// What the helper at `socket` answers `ask`, off the event loop.
pub(super) async fn asked<T: Send + 'static>(
    socket: Option<PathBuf>,
    ask: impl FnOnce(PathBuf) -> Result<T, CannotShare> + Send + 'static,
) -> Result<T, CannotShare> {
    let socket = socket.ok_or(CannotShare::NotOnThisSystem)?;
    let answer = crate::rt::spawn_blocking(move || ask(socket)).await;
    answer.unwrap_or_else(|why| {
        log::error!(target: "citadel", "[VPN] asking the helper to lend the line failed: {why}");
        Err(CannotShare::Failed)
    })
}

struct Opened {
    device: OwnedFd,
    rules: ExitRules,
    held: Held,
}

/// An exit the helper has set up: for one start. Dropped, whether started or not, it is taken
/// down at once.
pub(crate) struct HelperExit(Mutex<Option<Opened>>);

impl HelperExit {
    /// Has the helper at `socket` set the egress of `role` up, on the machine whose networks are
    /// `own`: before the exit is offered to anyone.
    pub(crate) async fn open(
        socket: Option<PathBuf>,
        role: &ExitRole,
        own: &dyn MachineNetworks,
    ) -> Result<Self, CannotShare> {
        let own = own.own().map_err(|why| {
            log::error!(target: "citadel", "[VPN] this computer's networks are unreadable: {why}");
            CannotShare::Failed
        })?;
        let rules = role.rules.clone();
        let on = ShareOn {
            mtu: VPN_MTU,
            rules: rules.clone(),
            own: own.nets().to_vec(),
        };
        let open = move |socket: PathBuf| {
            let (shared, device) = Shared::on(&socket, WITHIN, on)?;
            let end = shared.end().map_err(|_| CannotShare::Failed)?;
            Ok((shared, end, device))
        };
        let (shared, _end, device) = asked(socket, open).await?;
        let held = Held {
            shared: Some(shared),
            own,
            _end,
        };
        Ok(Self(Mutex::new(Some(Opened {
            device,
            rules,
            held,
        }))))
    }
}

impl ExitEgress for HelperExit {
    fn ready(&self, exit: &ExitRole) -> Result<ReadyExit, String> {
        let mut opened = self.0.lock();
        let opened = opened.take_if(|opened| opened.rules == exit.rules);
        let Opened { device, held, .. } =
            opened.ok_or("the helper holds no exit with these rules")?;
        let exit = exit.clone();
        Ok(Box::new(move |run| {
            let (setup, clients) = exit.setup(run);
            Box::pin(async move {
                let (serve, _guard) = adopt_exit(device, setup.mtu, setup.profile)?;
                Ok(serve_held(setup, serve, held, clients).await)
            })
        }))
    }
}

/// The connection the helper has the exit up for.
struct Held {
    /// Away while the helper is asked.
    shared: Option<Shared>,
    /// As the helper was last told.
    own: OwnNetworks,
    /// Ends the exit with this, also while the helper is asked.
    _end: SharedEnd,
}

impl ExitHold for Held {
    fn look(&mut self, own: Option<OwnNetworks>) -> BoxFuture<'_, io::Result<()>> {
        Box::pin(async move {
            let news = own.filter(|own| *own != self.own);
            let mut shared = self
                .shared
                .take()
                .ok_or_else(|| ended(CannotShare::Failed))?;
            let ask = move || {
                let kept = match &news {
                    Some(own) => shared.networks(own.nets().to_vec()),
                    None => shared.ended().map_or(Ok(()), Err),
                };
                (shared, kept.map(|()| news))
            };
            let (shared, kept) = crate::rt::spawn_blocking(ask)
                .await
                .map_err(io::Error::other)?;
            if let Some(told) = kept.map_err(ended)? {
                self.own = told;
            }
            self.shared = Some(shared);
            Ok(())
        })
    }
}

/// Why the helper ended an exit, inside the error it ends with.
#[derive(Debug)]
struct LentNoLonger(CannotShare);

impl std::fmt::Display for LentNoLonger {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "the VPN helper ended the exit: {:?}", self.0)
    }
}

impl std::error::Error for LentNoLonger {}

fn ended(why: CannotShare) -> io::Error {
    io::Error::other(LentNoLonger(why))
}

/// The helper's reason, when it was the helper that `ended` the exit.
pub(crate) fn why_it_ended(ended: &Ended) -> Option<CannotShare> {
    let Ended::Io(why) = ended else {
        return None;
    };
    why.get_ref()?.downcast_ref().map(|LentNoLonger(why)| *why)
}

#[cfg(test)]
#[path = "lending_tests.rs"]
mod tests;
