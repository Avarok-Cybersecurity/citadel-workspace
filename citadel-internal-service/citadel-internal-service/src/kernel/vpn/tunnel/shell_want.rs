//! The tunnel's want of VPN on its server's connection: taken when it opens, held while the
//! tunnel is for that server and not paused, so that the connection makes a route that may carry
//! VPN again (`citadel_sdk::vpn::Wants`). A wait for a path that may not carry VPN ends early
//! once it may.

use futures::FutureExt;
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;

use super::super::ports::Carried;

pub(super) struct HeldWant<W>(Option<(u64, Arc<Mutex<W>>)>);

impl<W: Carried> HeldWant<W> {
    pub(super) fn none() -> Self {
        Self(None)
    }

    fn server(&self) -> Option<u64> {
        self.0.as_ref().map(|(server, _)| *server)
    }

    /// Holds the want `make` makes for `server`, whose connection may be a newer one. The want
    /// before it is let go after, so that one connection is wanted all along.
    pub(super) fn take_for(&mut self, server: u64, make: impl FnOnce() -> W) {
        self.0 = Some((server, Arc::new(Mutex::new(make()))));
    }

    /// The server has no ends now. A want whose path may carry VPN all the same counts on a
    /// connection that ended, and no wait may end by it.
    pub(super) fn without_ends(&mut self) {
        self.0 = self.0.take().filter(|(_, want)| {
            let now = want.try_lock().ok();
            now.is_none_or(|mut want| want.carried().now_or_never().is_none())
        });
    }

    /// Withdraws the want unless the tunnel is still for its server and not paused.
    pub(super) fn keep_for(&mut self, server: Option<u64>, paused: bool) {
        if paused || server != self.server() {
            self.0 = None;
        }
    }

    /// Waits `ms`, or, when `for_path` and a want is held, until the path may carry VPN if that
    /// is sooner.
    pub(super) fn wait(&self, ms: u32, for_path: bool) -> impl Future<Output = ()> + Send {
        let want = self.0.as_ref().filter(|_| for_path).map(|(_, w)| w.clone());
        async move {
            let delay = tokio::time::sleep(Duration::from_millis(u64::from(ms)));
            match want {
                Some(want) => {
                    let mut want = want.lock().await;
                    tokio::select! {
                        _ = delay => {}
                        _ = want.carried() => {}
                    }
                }
                None => delay.await,
            }
        }
    }

    #[cfg(test)]
    pub(super) fn held(&self) -> Option<u64> {
        self.server()
    }
}

#[cfg(test)]
#[path = "shell_want_tests.rs"]
mod tests;
