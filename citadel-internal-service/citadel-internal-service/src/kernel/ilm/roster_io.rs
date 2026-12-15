//! The account's rosters of its peers' devices, and its own: what ILM sends every message to
//! (roster.rs). `devices_of` answers from memory, as ILM asks on every outbound cycle; a task
//! of its own fetches admitted listings and keeps the rosters in the account's store.

use super::channel::AgentChannel;
use super::roster::Roster;
use super::HostIo;
use citadel_internal_service_connector::messenger::backend::CitadelWorkspaceBackend;
use citadel_internal_service_connector::messenger::{PeerAddress, WrappedMessage};
use citadel_sdk::logging::{debug, warn};
use intersession_layer_messaging::{Backend, DeviceDirectory};
use parking_lot::RwLock;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

const ROSTERS_KEY: &str = "ilm_rosters";

type Known = Arc<RwLock<HashMap<u64, Roster>>>;

pub(crate) struct Rosters {
    cid: u64,
    io: Arc<dyn HostIo>,
    known: Known,
    /// An account to fetch, and whether again even if fetched since the last refresh.
    fetch: UnboundedSender<(u64, bool)>,
}

impl Rosters {
    /// The account's rosters as stored, and the task that keeps them.
    /// Every known roster is fetched again each `refresh` (registry.rs `Pacing`).
    pub(crate) async fn start(
        cid: u64,
        io: Arc<dyn HostIo>,
        refresh: Duration,
    ) -> Result<Arc<Self>, String> {
        let backend = CitadelWorkspaceBackend::with_channel(cid, AgentChannel::new(io.clone()));
        let stored = backend
            .load_value(ROSTERS_KEY)
            .await
            .map_err(|e| format!("the device rosters: {e:?}"))?;
        let known: HashMap<u64, Roster> = match stored {
            Some(bytes) => {
                bincode2::deserialize(&bytes).map_err(|e| format!("the device rosters: {e}"))?
            }
            None => HashMap::new(),
        };
        let stored = known.clone();
        let known = Arc::new(RwLock::new(known));
        let (fetch, wanted) = unbounded_channel();
        drop(crate::rt::spawn(keep(
            cid,
            io.clone(),
            (known.clone(), stored),
            wanted,
            refresh,
        )));
        Ok(Arc::new(Self {
            cid,
            io,
            known,
            fetch,
        }))
    }
}

impl Rosters {
    /// `account`'s devices changed, as far as this agent can tell: fetch its listing now rather
    /// than at the next refresh.
    pub(crate) fn changed(&self, account: u64) {
        let _ = self.fetch.send((account, true));
    }

    /// The server says `account`'s listing changed. Only an account this agent already keeps a
    /// roster for is fetched: the notice names an account, and the server is not trusted to
    /// choose which listings this agent holds. What the listing now says is judged as any other.
    pub(crate) fn listing_changed(&self, account: u64) {
        if self.known.read().contains_key(&account) {
            self.changed(account);
        }
    }

    /// A new C2S session began: the server tells a session only of listings fetched over it, so
    /// every roster is fetched again over this one.
    pub(crate) fn session_began(&self) {
        let accounts: Vec<u64> = self.known.read().keys().copied().collect();
        accounts
            .into_iter()
            .for_each(|account| self.changed(account));
    }

    /// This device approved another for the account, which lists itself once it signs in: the
    /// own listing is fetched each `every` until it grows, for at most `for_up_to`.
    pub(crate) fn expect_own_device(self: &Arc<Self>, every: Duration, for_up_to: Duration) {
        let this = self.clone();
        let tries = for_up_to.as_millis() / every.as_millis().max(1);
        drop(crate::rt::spawn(async move {
            let before = this.own_devices().len();
            for _ in 0..tries {
                citadel_io::time::sleep(every).await;
                if this.own_devices().len() > before {
                    return;
                }
                this.changed(this.cid);
            }
        }));
    }

    /// This account's other devices, as far as known: what its mailbox reaches.
    pub(crate) fn own_devices(&self) -> Vec<PeerAddress> {
        self.devices_of(&self.cid)
            .map(|set| set.into_iter().collect())
            .unwrap_or_default()
    }

    /// The peers' devices with a mailbox: what the server holds frames for (peer_mailbox.rs).
    pub(crate) fn peer_devices(&self) -> Vec<PeerAddress> {
        self.known
            .read()
            .iter()
            .filter(|(account, _)| **account != self.cid)
            .flat_map(|(account, roster)| {
                let account = *account;
                roster
                    .mailboxes()
                    .into_iter()
                    .map(move |device| PeerAddress::new(account, device))
            })
            .collect()
    }

    /// Whether a mailbox reaches `device`, as last known (no fetch): one of this account's
    /// other devices on its roster, or a peer's device with a mailbox.
    pub(crate) fn listed(&self, device: &PeerAddress) -> bool {
        let known = self.known.read();
        let Some(roster) = known.get(&device.cid) else {
            return false;
        };
        if device.cid == self.cid {
            return roster.devices().is_some_and(|d| d.contains(&device.device));
        }
        roster.mailboxes().contains(&device.device)
    }
}

impl DeviceDirectory<WrappedMessage> for Rosters {
    fn devices_of(&self, account: &u64) -> Option<BTreeSet<PeerAddress>> {
        let linked: Vec<_> = self
            .io
            .connected_peers(self.cid)
            .into_iter()
            .filter_map(|(cid, device)| (cid == *account).then_some(device))
            .collect();
        let revoked = self.io.revoked_devices(self.cid, *account);
        let mut known = self.known.write();
        let roster = known.entry(*account).or_default();
        let mut fetch = roster.listed.is_none();
        for device in linked {
            fetch |= roster.linked(device);
        }
        roster.revoked.extend(revoked);
        let devices = roster.devices();
        drop(known);
        if fetch {
            let _ = self.fetch.send((*account, false));
        }
        devices.map(|set| {
            set.into_iter()
                .map(|d| PeerAddress::new(*account, d))
                .collect()
        })
    }
}

/// Fetches the accounts asked for, each at most once between refreshes, and every known one on
/// the refresh interval; stores the rosters after a round that changed them, and only then: ILM
/// asks for a listing on every outbound cycle while it has none, and a server that serves none
/// (or an agent with no messenger) would otherwise have every cycle write the store. Ends with
/// the account's ILM.
/// `stored` is what the store holds as the task starts.
async fn keep(
    cid: u64,
    io: Arc<dyn HostIo>,
    (known, mut stored): (Known, HashMap<u64, Roster>),
    mut wanted: UnboundedReceiver<(u64, bool)>,
    refresh: Duration,
) {
    let backend = CitadelWorkspaceBackend::with_channel(cid, AgentChannel::new(io.clone()));
    let mut fetched: HashSet<u64> = HashSet::new();
    let mut refresh = citadel_io::time::interval(refresh);
    loop {
        let accounts: Vec<u64> = tokio::select! {
            asked = wanted.recv() => match asked {
                Some((account, again)) => {
                    if again {
                        fetched.remove(&account);
                    }
                    vec![account]
                }
                None => return,
            },
            _ = refresh.tick() => {
                fetched.clear();
                known.read().keys().copied().collect()
            }
        };
        for account in accounts {
            if !fetched.insert(account) {
                continue;
            }
            match io.admitted_devices(cid, account).await {
                Ok(devices) => {
                    let revoked = io.revoked_devices(cid, account);
                    known
                        .write()
                        .entry(account)
                        .or_default()
                        .listed(devices.into_iter().collect(), revoked.into_iter().collect());
                }
                Err(e) => {
                    debug!(target: "citadel", "[ILM-ROSTER] {cid}: no listing for {account} yet: {e}")
                }
            }
        }
        let now = known.read().clone();
        if now == stored {
            continue;
        }
        let bytes = match bincode2::serialize(&now) {
            Ok(bytes) => bytes,
            Err(e) => {
                warn!(target: "citadel", "[ILM-ROSTER] {cid}: the rosters could not be encoded: {e}");
                continue;
            }
        };
        match backend.store_value(ROSTERS_KEY, &bytes).await {
            Ok(()) => stored = now,
            Err(e) => {
                warn!(target: "citadel", "[ILM-ROSTER] {cid}: the rosters could not be stored: {e:?}")
            }
        }
    }
}
