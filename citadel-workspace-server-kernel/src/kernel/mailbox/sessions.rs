//! One member session's view of the mailbox: the service that answers its frames, and the
//! queue of frames other sessions forward to it.

use super::catch_up::catch_up;
use super::verifier::CertifiedKeys;
use super::{KernelMailbox, MailboxHost};
use crate::kernel::server_identity::ServerIdentity;
use citadel_logging::error;
use citadel_multipath::messenger::Clock;
use citadel_multipath::path::{Batch, Deposit, DeviceKey};
use citadel_multipath::server::{
    Conversation, DepositNotifier, Expired, MailboxStore, Router, Service, StoreError,
};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

/// A live session: which one it is, whose account it is, its forwarding queue, and whose
/// listings it fetched.
struct Live {
    token: u64,
    user_id: String,
    queue: UnboundedSender<Vec<u8>>,
    watching: HashSet<Cid>,
}

type Lives = HashMap<DeviceId, Live>;

/// Every live session, by device. A device that signs in again replaces its entry, and with it
/// what the older session watched; the older session's ending then leaves the newer one's alone.
#[derive(Clone, Default)]
pub(super) struct Sessions {
    live: Arc<Mutex<Lives>>,
    next: Arc<AtomicU64>,
}

impl Sessions {
    fn with<T>(&self, f: impl FnOnce(&mut Lives) -> T) -> T {
        // A poisoned map only means a panic elsewhere mid-insert; its entries are still whole.
        let mut live = self.live.lock().unwrap_or_else(|p| p.into_inner());
        f(&mut live)
    }

    /// Every live session signed in as `user_id`.
    pub(super) fn of_user(&self, user_id: &str) -> Vec<DeviceId> {
        self.with(|live| {
            let theirs = live.iter().filter(|(_, s)| s.user_id == user_id);
            theirs.map(|(device, _)| *device).collect()
        })
    }
}

impl Router for Sessions {
    fn online(&self, device: DeviceId) -> bool {
        self.with(|live| live.contains_key(&device))
    }

    fn forward(&self, device: DeviceId, frame: Vec<u8>) -> bool {
        self.with(|live| {
            live.get(&device)
                .is_some_and(|session| session.queue.send(frame).is_ok())
        })
    }

    fn watch(&self, session: DeviceId, cid: Cid) {
        self.with(|live| {
            if let Some(session) = live.get_mut(&session) {
                session.watching.insert(cid);
            }
        })
    }

    fn watchers(&self, cid: Cid) -> Vec<DeviceId> {
        self.with(|live| {
            let watching = live.iter().filter(|(_, s)| s.watching.contains(&cid));
            watching.map(|(device, _)| *device).collect()
        })
    }
}

/// The host as the service's store, publishing in the session's account's name.
pub(super) struct HostStore {
    host: Arc<dyn MailboxHost>,
    user_id: String,
}

impl MailboxStore for HostStore {
    async fn deposit(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        at: Instant,
    ) -> Result<Deposit, StoreError> {
        self.host.deposit(to, env, at).await
    }
    async fn take(&self, dev: DeviceId, after: Cursor, max: u32) -> Result<Batch, StoreError> {
        self.host.take(dev, after, max).await
    }
    async fn ack(&self, dev: DeviceId, up_to: Cursor) -> Result<(), StoreError> {
        self.host.ack(dev, up_to).await
    }
    async fn expire(&self, now: Instant, until: Instant) -> Result<Vec<Expired>, StoreError> {
        self.host.expire(now, until).await
    }
    async fn publish(&self, dev: DeviceId, key: DeviceKey) -> Result<(), StoreError> {
        self.host.publish(&self.user_id, dev, key).await
    }
    async fn devices(&self, cid: Cid) -> Result<Vec<(DeviceId, DeviceKey)>, StoreError> {
        self.host.devices(cid).await
    }
}

pub(super) struct HostNotifier {
    host: Arc<dyn MailboxHost>,
    identity: Arc<ServerIdentity>,
}

impl DepositNotifier for HostNotifier {
    async fn deposited(&self, to: DeviceId, up_to: Cursor, at: Instant, c: Conversation) {
        let now = WallClock.now();
        match catch_up(&*self.host, &self.identity, to, up_to, at, c, now).await {
            Ok(catch_up) => self.host.deposited(catch_up).await,
            Err(why) => error!(target: "citadel", "No catch-up for {to:?}'s deposit: {why}"),
        }
    }
    async fn acked(&self, device: DeviceId, up_to: Cursor) {
        self.host.acked(device, up_to).await
    }
}

/// Milliseconds since the Unix epoch, from the platform's clock (`crate::platform`).
pub(super) struct WallClock;

impl Clock for WallClock {
    fn now(&self) -> Instant {
        let since = crate::platform::SystemTime::now().duration_since(crate::platform::UNIX_EPOCH);
        // A clock before 1970 reads as 1970: every deposit then expires late, never early.
        Instant(since.map_or(0, |d| d.as_millis() as u64))
    }
}

pub struct SessionMailbox {
    service: Service<HostStore, Sessions, HostNotifier, WallClock, CertifiedKeys>,
    device: DeviceId,
    token: u64,
    outbound: UnboundedReceiver<Vec<u8>>,
}

impl SessionMailbox {
    pub(super) fn open(mailbox: &KernelMailbox, user_id: &str, device: DeviceId) -> Self {
        let (tx, outbound) = unbounded_channel();
        let token = mailbox.sessions.next.fetch_add(1, Ordering::Relaxed);
        let session = Live {
            token,
            user_id: user_id.to_string(),
            queue: tx,
            watching: HashSet::new(),
        };
        mailbox.sessions.with(|live| live.insert(device, session));
        let service = Service {
            store: HostStore {
                host: mailbox.host.clone(),
                user_id: user_id.to_string(),
            },
            router: mailbox.sessions.clone(),
            notifier: HostNotifier {
                host: mailbox.host.clone(),
                identity: mailbox.identity.clone(),
            },
            clock: WallClock,
            verifier: mailbox.keys.clone(),
            limits: mailbox.limits,
        };
        Self {
            service,
            device,
            token,
            outbound,
        }
    }

    /// The reply to a server-operation frame this session sent, if it was a request.
    pub async fn answer(&self, frame: &[u8]) -> Option<Vec<u8>> {
        self.service.handle(self.device, frame).await
    }

    /// The next frame another session forwarded here. Pending forever without a mailbox.
    pub async fn next_forwarded(session: &mut Option<SessionMailbox>) -> Option<Vec<u8>> {
        match session {
            Some(s) => s.outbound.recv().await,
            None => std::future::pending().await,
        }
    }
}

impl Drop for SessionMailbox {
    fn drop(&mut self) {
        let (device, token) = (self.device, self.token);
        let sessions = &self.service.router;
        sessions.with(|live| {
            if live.get(&device).is_some_and(|s| s.token == token) {
                live.remove(&device);
            }
        });
    }
}
