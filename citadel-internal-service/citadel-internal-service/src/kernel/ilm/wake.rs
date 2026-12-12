//! Waking a member whose device stopped acknowledging: a phone the OS suspended keeps its P2P link
//! looking alive for a while, and ILM's frames to it go unanswered. Once a direct message to a
//! member, or an invitation to a group, has waited [`UNACKED_BEFORE_WAKE`] unacknowledged, this account deposits one wake in the
//! member's device mailbox (sealed to each of the member's verified devices by the messenger), and
//! the server's notifier turns that deposit into a content-free push. The push only brings the app
//! back; the message itself still arrives over ILM, which keeps retrying until a link reaches it.
//!
//! One wake per batch: a member is woken again only after everything that was waiting when it was
//! woken has been acknowledged, and a newer message has then waited as long. No reminders: a wake
//! nobody takes within [`WAKE_TTL_MS`] expires in the sender's outbox, which then sends only its
//! tombstone, and a tombstone wakes no one (citadel-multipath server `store_for`).
//!
//! An invitation is woken for exactly as a message is: the same body, deposit and batch, so nothing
//! outside this agent can tell the two apart. How often it may be is limited (invite_wake.rs).
//! A message in a group never comes here: it does not travel over ILM.
//!
//! The decision is pure ([`WakeBatches`]); what is waiting, the clock and the deposit are a
//! [`WakePort`] (wake_io.rs is the agent's).

use super::invite_wake::InviteWakes;
use async_trait::async_trait;
use citadel_sdk::logging::{debug, info, warn};
use std::collections::BTreeMap;
use std::time::Duration;

/// ILM retransmits an unacknowledged frame about once a second, so a device that can answer
/// acknowledges within a few seconds even over a relayed link. Fifteen seconds is a dozen or more
/// unanswered retransmits: the device is asleep or gone, not slow. Much longer and a message to a
/// suspended phone sits unannounced; much shorter and a brief network stall pushes a phone that
/// was about to answer anyway.
pub(crate) const UNACKED_BEFORE_WAKE: Duration = Duration::from_secs(15);

/// How often the waiting messages are looked at. Bounds how late past [`UNACKED_BEFORE_WAKE`] a
/// wake goes out; each look is one read of the account's outbound queue.
pub(crate) const WAKE_CHECK_EVERY: Duration = Duration::from_secs(5);

/// How long a wake is worth delivering: as long as the push it rides (tenant-worker
/// `WEB_PUSH_TTL_SECONDS`, a day), and no longer than a server keeps a deposit (`[mailbox]
/// max_ttl_ms`, a day in kernel.toml and the tenant's config). A server that kept it less would
/// drop it first, and the outbox, still holding it, would deposit it again: a second push.
pub(crate) const WAKE_TTL_MS: u64 = 24 * 60 * 60 * 1000;

/// The body of a wake: it says nothing, and every device that takes one lets it go at once
/// (multipath/live/split.rs). Never an ILM frame (own_mailbox.rs `MAGIC` differs).
pub(crate) const WAKE_BODY: &[u8] = b"CWK1";

/// Whether a mailbox body is a wake.
pub(crate) fn is_wake_body(body: &[u8]) -> bool {
    body == WAKE_BODY
}

/// A direct message or an invitation to `member` that its devices have not acknowledged, queued at
/// `queued_at_ms`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Unacked {
    pub member: u64,
    pub queued_at_ms: u64,
    /// The group an invitation is to; `None` for a message.
    pub invited_to: Option<String>,
}

/// Which members were woken, and when: the batch each wake covers.
#[derive(Debug, Default)]
pub(crate) struct WakeBatches {
    woken_at_ms: BTreeMap<u64, u64>,
    /// `None` until read from the store: no invitation wakes anybody before that.
    invites: Option<InviteWakes>,
}

impl WakeBatches {
    /// The members to wake now, given everything unacknowledged and the time. Each is recorded as
    /// woken; `not_woken` undoes that when its deposit fails.
    pub(crate) fn due(&mut self, unacked: &[Unacked], now_ms: u64, after: Duration) -> Vec<u64> {
        let oldest = oldest_by_member(unacked.iter());
        // A batch ends once everything waiting at its wake was acknowledged: what still waits
        // was queued after the wake, or nothing does.
        self.woken_at_ms
            .retain(|member, woken| oldest.get(member).is_some_and(|at| *at <= *woken));
        let after_ms = u64::try_from(after.as_millis()).unwrap_or(u64::MAX);
        let due: Vec<u64> = oldest_by_member(unacked.iter().filter(|w| self.may_wake(w, now_ms)))
            .into_iter()
            .filter(|(member, at)| {
                !self.woken_at_ms.contains_key(member) && now_ms.saturating_sub(*at) >= after_ms
            })
            .map(|(member, _)| member)
            .collect();
        for member in &due {
            let _ = self.woken_at_ms.insert(*member, now_ms);
        }
        due
    }

    fn may_wake(&self, waiting: &Unacked, now_ms: u64) -> bool {
        match (&waiting.invited_to, &self.invites) {
            (None, _) => true,
            (Some(_), None) => false,
            (Some(group), Some(invites)) => invites.allows(waiting.member, group, now_ms),
        }
    }

    /// `member`'s wake was not deposited: it is due again at the next look.
    pub(crate) fn not_woken(&mut self, member: u64) {
        let _ = self.woken_at_ms.remove(&member);
    }
}

fn oldest_by_member<'a>(waiting: impl Iterator<Item = &'a Unacked>) -> BTreeMap<u64, u64> {
    let mut oldest: BTreeMap<u64, u64> = BTreeMap::new();
    for one in waiting {
        let at = oldest.entry(one.member).or_insert(one.queued_at_ms);
        *at = (*at).min(one.queued_at_ms);
    }
    oldest
}

/// What deciding and waking needs from outside.
#[async_trait]
pub(crate) trait WakePort: Send + Sync {
    /// Every direct message and invitation this account sent another account that is not yet
    /// acknowledged.
    async fn unacked(&self) -> Result<Vec<Unacked>, String>;
    /// Deposit one wake for every verified device of `member`.
    async fn wake(&self, member: u64) -> Result<(), String>;
    /// Whom this account's invitations woke, as last kept; none if nothing was.
    async fn invite_wakes(&self) -> Result<InviteWakes, String>;
    async fn keep_invite_wakes(&self, wakes: &InviteWakes) -> Result<(), String>;
    /// The clock `Unacked::queued_at_ms` is on.
    fn now_ms(&self) -> u64;
}

/// One look: wake whoever is due. A failed read wakes nobody; a failed deposit is tried again at
/// the next look, since no push went out for it.
pub(crate) async fn check(batches: &mut WakeBatches, port: &dyn WakePort, after: Duration) {
    let unacked = match port.unacked().await {
        Ok(unacked) => unacked,
        Err(why) => {
            debug!(target: "citadel", "[WAKE] the waiting messages were not read: {why}");
            return;
        }
    };
    if batches.invites.is_none() && unacked.iter().any(|w| w.invited_to.is_some()) {
        match port.invite_wakes().await {
            Ok(wakes) => batches.invites = Some(wakes),
            Err(why) => {
                debug!(target: "citadel", "[WAKE] whom invitations woke was not read: {why}")
            }
        }
    }
    let now_ms = port.now_ms();
    for member in batches.due(&unacked, now_ms, after) {
        match port.wake(member).await {
            Ok(()) => {
                info!(target: "citadel", "[WAKE] {member} has not acknowledged for {after:?}: woken");
                woke_for_invitations(batches, port, (member, &unacked, now_ms)).await;
            }
            Err(why) => {
                debug!(target: "citadel", "[WAKE] {member} was not woken: {why}");
                batches.not_woken(member);
            }
        }
    }
}

/// Records that the wake of `member` was for the invitations among `unacked` too. Counted here even
/// if it cannot be kept, so only a restart could forget it.
async fn woke_for_invitations(
    batches: &mut WakeBatches,
    port: &dyn WakePort,
    (member, unacked, now_ms): (u64, &[Unacked], u64),
) {
    let groups: Vec<String> = unacked
        .iter()
        .filter(|w| w.member == member)
        .filter_map(|w| w.invited_to.clone())
        .collect();
    let Some(invites) = batches.invites.as_mut().filter(|_| !groups.is_empty()) else {
        return;
    };
    invites.woke(member, &groups, now_ms);
    if let Err(why) = port.keep_invite_wakes(invites).await {
        warn!(target: "citadel", "[WAKE] that an invitation woke {member} was not kept: {why}");
    }
}

/// Looks every `every` until `stopped` says the account's ILM is gone.
pub(crate) async fn run(
    port: Box<dyn WakePort>,
    every: Duration,
    after: Duration,
    stopped: impl Fn() -> bool + Send,
) {
    let mut batches = WakeBatches::default();
    let mut every = citadel_io::time::interval(every);
    loop {
        let _ = every.tick().await;
        if stopped() {
            return;
        }
        check(&mut batches, port.as_ref(), after).await;
    }
}

#[cfg(test)]
#[path = "wake_tests.rs"]
mod tests;
