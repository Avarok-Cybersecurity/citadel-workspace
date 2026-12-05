//! One member session's view of the mailbox: the service that answers its frames, and the
//! queue of frames other sessions forward to it.

use super::verifier::CertifiedKeys;
use super::{KernelMailbox, MailboxHost};
use citadel_multipath::messenger::Clock;
use citadel_multipath::path::{Batch, Deposit, DeviceKey};
use citadel_multipath::server::{
    Conversation, DepositNotifier, Expired, MailboxStore, Router, Service, StoreError,
};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

type Live = HashMap<DeviceId, (u64, UnboundedSender<Vec<u8>>)>;

/// Every live session's forwarding queue, by device. A device that signs in again replaces its
/// entry; the older session's ending then leaves the newer one's alone.
#[derive(Clone, Default)]
pub(super) struct Sessions {
    live: Arc<Mutex<Live>>,
    next: Arc<AtomicU64>,
}

impl Sessions {
    fn with<T>(&self, f: impl FnOnce(&mut Live) -> T) -> T {
        // A poisoned map only means a panic elsewhere mid-insert; its entries are still whole.
        let mut live = self.live.lock().unwrap_or_else(|p| p.into_inner());
        f(&mut live)
    }
}

impl Router for Sessions {
    fn online(&self, device: DeviceId) -> bool {
        self.with(|live| live.contains_key(&device))
    }

    fn forward(&self, device: DeviceId, frame: Vec<u8>) -> bool {
        self.with(|live| {
            live.get(&device)
                .is_some_and(|(_, tx)| tx.send(frame).is_ok())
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

pub(super) struct HostNotifier(Arc<dyn MailboxHost>);

impl DepositNotifier for HostNotifier {
    async fn deposited(&self, to: DeviceId, up_to: Cursor, at: Instant, c: Conversation) {
        self.0.deposited(to, up_to, at, c).await
    }
    async fn acked(&self, device: DeviceId, up_to: Cursor) {
        self.0.acked(device, up_to).await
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
        mailbox
            .sessions
            .with(|live| live.insert(device, (token, tx)));
        let service = Service {
            store: HostStore {
                host: mailbox.host.clone(),
                user_id: user_id.to_string(),
            },
            router: mailbox.sessions.clone(),
            notifier: HostNotifier(mailbox.host.clone()),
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
            if live.get(&device).is_some_and(|(t, _)| *t == token) {
                live.remove(&device);
            }
        });
    }
}
