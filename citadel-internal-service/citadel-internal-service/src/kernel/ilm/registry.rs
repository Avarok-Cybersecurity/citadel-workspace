//! Which accounts have an agent-hosted ILM, and the one place one is started.

pub(crate) use super::host::IlmHost;
use super::HostIo;
use citadel_internal_service_connector::messenger::{wire, IlmOptions, ACCOUNT_ILM_OPTIONS};
use citadel_internal_service_types::MessageNotification;
use citadel_sdk::logging::{error, info};
use intersession_layer_messaging::Numbering;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{OwnedRwLockWriteGuard, RwLock};

/// The account options, and internal HTTP: the agent validates every `citadel-ihttp/1`
/// envelope before a window sees one (kernel/apps/ihttp), so its ILM may say it reads them.
pub(crate) const AGENT_ILM_OPTIONS: IlmOptions = IlmOptions {
    internal_http: true,
    ..ACCOUNT_ILM_OPTIONS
};

#[derive(Debug)]
pub(crate) enum StartError {
    /// Stopped (the session ended) while its stored state was loading.
    StoppedWhileStarting(u64),
    Backend(String),
    /// The account's store did not answer in time.
    TimedOut(Duration),
}

impl std::fmt::Display for StartError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StartError::StoppedWhileStarting(cid) => {
                write!(f, "session {cid} ended while its ILM was loading")
            }
            StartError::Backend(reason) => {
                write!(f, "its stored state could not be read: {reason}")
            }
            StartError::TimedOut(limit) => {
                write!(f, "its store did not answer within {limit:?}")
            }
        }
    }
}

enum Slot {
    /// Reserved by the start holding this ticket.
    Starting(u64),
    Running(Arc<IlmHost>),
}

/// At most one ILM per CID, ever: the slot is reserved before the async load,
/// so two starts for one account cannot both succeed -- two ILMs over one
/// account's keys is exactly the corruption this module exists to prevent.
/// How often an account's ILM looks again: at the device listings of the accounts it sends to,
/// and in its own mailbox for what its other devices sent.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Pacing {
    /// A device added or revoked elsewhere reaches the senders within this, at the latest.
    pub roster_refresh: Duration,
    /// What another device of the account sent shows here within this.
    pub own_sync: Duration,
    /// A start that has not read the account's stored state by then is abandoned and reported.
    pub start_limit: Duration,
    /// How long a send refused by a replaced ILM waits for the new one (sending.rs).
    pub replacement_wait: Duration,
}

pub(crate) const AGENT_PACING: Pacing = Pacing {
    roster_refresh: Duration::from_secs(10 * 60),
    own_sync: Duration::from_secs(3),
    start_limit: Duration::from_secs(30),
    // Under the page's own wait for the answer (LOCALDB_REQUEST_MS, 5 s), so it hears why.
    replacement_wait: Duration::from_secs(4),
};

pub(crate) struct IlmRegistry {
    hosts: Mutex<HashMap<u64, Slot>>,
    tickets: AtomicU64,
    pub(super) pacing: Pacing,
    /// One per account, kept across its ILMs: a stopped one may still be held by a send.
    numberings: Mutex<HashMap<u64, Numbering>>,
    /// Why an account's last start failed, until one succeeds: what a send is told.
    failures: Mutex<HashMap<u64, String>>,
    /// Told each time an account's ILM starts running (sending.rs).
    pub(super) started: tokio::sync::Notify,
    /// One send at a time per account, in arrival order (sending.rs).
    pub(super) turns: Mutex<HashMap<u64, Arc<tokio::sync::Mutex<()>>>>,
    /// Held to read while an ILM loads, and to write while none may run.
    standstill: Arc<RwLock<()>>,
}

/// No account's ILM runs, nor starts, while this is held.
pub(crate) struct Standstill {
    /// The accounts whose ILM was stopped, for the caller to host again once this is gone.
    pub(crate) accounts: Vec<u64>,
    /// Each of them let go of its account's store.
    pub(crate) ended: bool,
    _held: OwnedRwLockWriteGuard<()>,
}

/// A stopped ILM finishes the write it is in the middle of. One that takes longer is stuck.
pub(super) const ENDS_WITHIN: Duration = Duration::from_secs(10);

impl IlmRegistry {
    pub(crate) fn new(pacing: Pacing) -> Self {
        Self {
            hosts: Mutex::default(),
            tickets: AtomicU64::default(),
            pacing,
            numberings: Mutex::default(),
            failures: Mutex::default(),
            started: tokio::sync::Notify::new(),
            turns: Mutex::default(),
            standstill: Arc::default(),
        }
    }

    /// The account's running ILM, starting it if there is none. A start
    /// already in progress for the CID is not duplicated: the caller is told
    /// to come back, as `None`.
    pub(crate) async fn ensure(
        &self,
        cid: u64,
        io: Arc<dyn HostIo>,
    ) -> Result<Option<Arc<IlmHost>>, StartError> {
        let ticket = self.tickets.fetch_add(1, Ordering::Relaxed);
        {
            let mut hosts = self.hosts.lock();
            match hosts.get(&cid) {
                Some(Slot::Running(host)) => return Ok(Some(host.clone())),
                Some(Slot::Starting(_)) => return Ok(None),
                None => {
                    hosts.insert(cid, Slot::Starting(ticket));
                }
            }
        }

        let numbering = self.numberings.lock().entry(cid).or_default().clone();
        let limit = self.pacing.start_limit;
        let started = {
            let _loading = self.standstill.read().await;
            citadel_io::time::timeout(limit, IlmHost::start(cid, io, self.pacing, numbering)).await
        }
        .map_err(|_| StartError::TimedOut(limit))
        .and_then(|started| started.map_err(StartError::Backend));

        let mut hosts = self.hosts.lock();
        let still_reserved = matches!(hosts.get(&cid), Some(Slot::Starting(t)) if *t == ticket);
        match started {
            Err(err) => {
                if still_reserved {
                    hosts.remove(&cid);
                }
                error!(target: "citadel", "[ILM-HOST] {cid}: could not start: {err}");
                self.failures.lock().insert(cid, err.to_string());
                Err(err)
            }
            // Stopped meanwhile: honour it. Dropping the host stops its loops.
            Ok(_) if !still_reserved => Err(StartError::StoppedWhileStarting(cid)),
            Ok(host) => {
                let host = Arc::new(host);
                self.failures.lock().remove(&cid);
                hosts.insert(cid, Slot::Running(host.clone()));
                self.started.notify_waiters();
                info!(target: "citadel", "[ILM-HOST] {cid}: the agent now hosts this account's ILM");
                Ok(Some(host))
            }
        }
    }

    /// Why the account's messaging failed to start, if its last start failed.
    pub(crate) fn start_failure(&self, cid: u64) -> Option<String> {
        self.failures.lock().get(&cid).cloned()
    }

    pub(crate) fn get(&self, cid: u64) -> Option<Arc<IlmHost>> {
        match self.hosts.lock().get(&cid) {
            Some(Slot::Running(host)) => Some(host.clone()),
            _ => None,
        }
    }

    /// Every account the agent hosts right now.
    pub(crate) fn hosted(&self) -> Vec<u64> {
        self.hosts
            .lock()
            .iter()
            .filter(|(_, slot)| matches!(slot, Slot::Running(_)))
            .map(|(cid, _)| *cid)
            .collect()
    }

    pub(super) fn is_starting(&self, cid: u64) -> bool {
        matches!(self.hosts.lock().get(&cid), Some(Slot::Starting(_)))
    }

    pub(crate) fn is_hosted(&self, cid: u64) -> bool {
        self.hosts.lock().contains_key(&cid)
    }

    /// The session ended. A start still loading finds its reservation gone and
    /// discards what it built.
    pub(crate) fn stop(&self, cid: u64) {
        if self.hosts.lock().remove(&cid).is_some() {
            info!(target: "citadel", "[ILM-HOST] {cid}: stopped");
        }
    }

    /// Stops every ILM and waits until each has let go of its account's store: what one writes
    /// late would land in the records that are about to take the store's place.
    pub(crate) async fn stand_still(&self) -> Standstill {
        let held = self.standstill.clone().write_owned().await;
        let accounts = self.hosted();
        let mut ending = Vec::new();
        for cid in &accounts {
            ending.extend(self.get(*cid).map(|host| host.inbound.clone()));
            self.stop(*cid);
        }
        let ended = async {
            for inbound in &ending {
                // Its ILM owns the other end.
                inbound.closed().await;
            }
        };
        let ended = citadel_io::time::timeout(ENDS_WITHIN, ended).await.is_ok();
        Standstill {
            accounts,
            ended,
            _held: held,
        }
    }

    /// Hand an arrived P2P message to its account's ILM.
    ///
    /// `Err` gives the notification back, untouched, when the bytes are not an ILM
    /// frame (Yjs and the plain messaging service travel raw, by design). An ILM
    /// frame that cannot be read (unknown codec, corrupt), or comes while the
    /// account's ILM is not running (it is starting, or its records are moving to
    /// another agent), is dropped: the sender retransmits it, and it is not a
    /// message anyone should see.
    pub(crate) fn feed(
        &self,
        notification: MessageNotification,
    ) -> Result<(), MessageNotification> {
        match wire::decode_notification(&notification.message) {
            Ok(decoded) => {
                let Some(host) = self.get(notification.cid) else {
                    info!(target: "citadel", "[ILM-HOST] {}: a frame from {} while its ILM is not running; dropped", notification.cid, notification.peer_cid);
                    return Ok(());
                };
                let Some(over) = host.arrived_over(notification.peer_cid) else {
                    // The sender retransmits it once a link names its device.
                    error!(target: "citadel", "[ILM-HOST] {}: a frame from {} with no live link to it; dropped", host.cid, notification.peer_cid);
                    return Ok(());
                };
                let frame = wire::into_inbound_frame(decoded, notification, over);
                if host.inbound.send(frame).is_err() {
                    error!(target: "citadel", "[ILM-HOST] {}: its ILM has stopped; frame dropped", host.cid);
                }
                Ok(())
            }
            Err(wire::DecodeError::Unreadable(reason)) => {
                error!(target: "ism", "[WIRE] dropping an extended frame from peer {}: {reason}", notification.peer_cid);
                Ok(())
            }
            Err(wire::DecodeError::NotAFrame(_)) => Err(notification),
        }
    }
}
