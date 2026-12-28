//! The standing book (`standing.rs`), kept where the pins are kept (`pins.rs`'s stores). Every
//! change is saved before it enters the book, so nothing is signed, approved or revoked on a
//! standing a crash could lose. One change runs at a time.

use super::pins::PeerKeyStore;
use super::standing::{DeviceSignInSecret, Standing, StandingBook};
use parking_lot::Mutex;
use std::sync::Arc;

impl<T, R: citadel_sdk::prelude::Ratchet> crate::kernel::CitadelWorkspaceService<T, R> {
    /// This agent's device standings, set with its P2P key-exchange identity.
    pub(crate) fn device_standings(&self) -> Result<&Arc<DeviceStandings>, String> {
        self.p2p_kex_standings.get().ok_or_else(|| {
            "this agent keeps no device standings (CitadelWorkspaceService::p2p_kex_identity)"
                .to_string()
        })
    }

    /// `cid` begins here with a new identity, recovered or registered on a device that held no
    /// such account: drops what an earlier one of the same username left (its number is the same).
    pub(crate) async fn drop_leftover_standing(&self, cid: u64) {
        let Ok(standings) = self.device_standings() else {
            return;
        };
        if let Err(err) = standings.forget(cid).await {
            citadel_sdk::logging::error!(target: "citadel", "[Devices] {cid} began here, but what an earlier account of its username left could not be dropped, so its notifications and pairings are refused until it is removed from this device and recovered: {err}");
        }
    }

    /// The key session `cid`'s account record holds (`Connection::p2p_kex_signer`).
    pub(crate) fn account_key(
        &self,
        cid: u64,
    ) -> Result<citadel_sdk::prelude::AccountSigningKey, String> {
        self.server_connection_map
            .read()
            .get(&cid)
            .and_then(|session| session.p2p_kex_signer.clone())
            .ok_or_else(|| "this session holds no account key".to_string())
    }
}

pub(crate) struct DeviceStandings {
    book: Mutex<StandingBook>,
    store: Arc<dyn PeerKeyStore>,
    changing: tokio::sync::Mutex<()>,
}

impl DeviceStandings {
    /// Loads the saved book. One that does not parse is an error: a standing is never
    /// silently forgotten, which would make a certified device sign as an identity.
    pub(crate) async fn load(store: Arc<dyn PeerKeyStore>) -> Result<Arc<Self>, String> {
        let book = match store.load().await? {
            Some(bytes) => StandingBook::decode(&bytes)?,
            None => StandingBook::default(),
        };
        Ok(Arc::new(Self {
            book: Mutex::new(book),
            store,
            changing: tokio::sync::Mutex::new(()),
        }))
    }

    /// `cid`'s standing here; `None` is the first-device rule (`standing::sign`).
    pub(crate) fn get(&self, cid: u64) -> Option<Standing> {
        self.book.lock().get(cid).cloned()
    }

    /// The sign-in of an account this device enrolled in.
    pub(crate) fn sign_in(&self, cid: u64) -> Option<DeviceSignInSecret> {
        self.book.lock().sign_in(cid).cloned()
    }

    /// Records an enrolled account's standing and its device sign-in together, saved before
    /// either takes effect.
    pub(crate) async fn enrolled(
        &self,
        cid: u64,
        standing: Standing,
        sign_in: DeviceSignInSecret,
    ) -> Result<(), String> {
        let _one = self.changing.lock().await;
        let mut next = self.book.lock().clone();
        next.set(cid, standing);
        next.set_sign_in(cid, sign_in);
        self.store.save(next.encode()?).await?;
        *self.book.lock() = next;
        Ok(())
    }

    /// Applies `change` to `cid`'s standing and saves the result before it takes effect.
    /// `change` sees the current standing and returns the next one with what to answer, or an
    /// error that leaves everything as it was.
    pub(crate) async fn change<T, E: From<String>>(
        &self,
        cid: u64,
        change: impl FnOnce(Option<&Standing>) -> Result<(Standing, T), E>,
    ) -> Result<T, E> {
        let _one = self.changing.lock().await;
        let mut next = self.book.lock().clone();
        let (standing, answer) = change(next.get(cid))?;
        next.set(cid, standing);
        self.store.save(next.encode()?).await?;
        *self.book.lock() = next;
        Ok(answer)
    }

    /// Drops `cid`'s standing and device sign-in: an account recovered on this device has a new
    /// identity here, and what the earlier one signed does not hold under it.
    pub(crate) async fn forget(&self, cid: u64) -> Result<(), String> {
        let _one = self.changing.lock().await;
        let mut next = self.book.lock().clone();
        next.remove(cid);
        self.store.save(next.encode()?).await?;
        *self.book.lock() = next;
        Ok(())
    }

    /// The book as its store keeps it, for a handover to this device's other agent.
    pub(crate) fn encoded(&self) -> Result<Vec<u8>, String> {
        self.book.lock().encode()
    }

    /// Takes the book a handover brought (the other agent's, newer by generation) in place of
    /// this one. It must read, and it is saved before it takes effect.
    pub(crate) async fn adopt(&self, bytes: &[u8]) -> Result<(), String> {
        let _one = self.changing.lock().await;
        let next = StandingBook::decode(bytes)?;
        self.store.save(next.encode()?).await?;
        *self.book.lock() = next;
        Ok(())
    }
}

#[cfg(test)]
#[path = "standings_tests.rs"]
mod tests;
