//! Sending: fan out to every device of the recipient (M4).

pub use super::outcome::{Outcome, Report, Route, SendError, SendOpts};
use super::{Clock, Entropy, Messenger};
use crate::ids::{Cid, DeviceId, Seq};
use crate::outbox::{Expiry, OutboxEntry, OutboxStore};
use crate::path::{DeviceEntry, Listing, PeerPath, ServerPath};
use crate::state::{AccountState, DeviceCrypto, Unverified};
use crate::wire::{Header, Kind};
use alloc::vec::Vec;

pub type Body<'a> = &'a [u8];

impl<S, P, A, C, K, O> Messenger<S, P, A, C, K, O>
where
    S: ServerPath,
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    /// The devices of `to` that a send would seal to now: listed by the server, verified, and
    /// not this device. What another layer that delivers to every device of an account sends to.
    pub async fn admitted_devices(&mut self, to: Cid) -> Result<Vec<DeviceId>, SendError> {
        let Some(listing) = self.fresh_listing(to).await else {
            return Err(SendError::NoDirectory(to));
        };
        let mut skipped = Vec::new();
        let admitted = self.admitted(to, &listing, &mut skipped)?;
        Ok(admitted.into_iter().map(|e| e.device).collect())
    }

    /// Queue `body` for every device of `to` and make one attempt at each.
    pub async fn send(
        &mut self,
        to: Cid,
        body: Body<'_>,
        opts: SendOpts,
    ) -> Result<Report, SendError> {
        self.send_group(&[to], body, opts).await
    }

    /// The group mailbox (v1): one sealed copy for every verified device of every member of `to`,
    /// under one message id, each in its own device's seq stream. All or nothing at the door: a
    /// member whose devices are unknown, who has none, or none that verifies, a served
    /// revocation list that is stale or forged, or more devices than `Limits::max_recipients`,
    /// refuses the whole send before any seq is minted. A device that does not verify is
    /// skipped and named in the report.
    pub async fn send_group(
        &mut self,
        to: &[Cid],
        body: Body<'_>,
        opts: SendOpts,
    ) -> Result<Report, SendError> {
        let mut targets: Vec<DeviceEntry> = Vec::new();
        let mut skipped = Vec::new();
        for cid in to {
            let Some(listing) = self.fresh_listing(*cid).await else {
                return Err(SendError::NoDirectory(*cid));
            };
            for entry in self.admitted(*cid, &listing, &mut skipped)? {
                if !targets.iter().any(|t| t.device == entry.device) {
                    targets.push(entry);
                }
            }
        }
        if targets.is_empty() {
            return Err(SendError::NoRecipients);
        }
        if targets.len() > self.limits.max_recipients {
            return Err(SendError::TooManyRecipients {
                devices: targets.len(),
                cap: self.limits.max_recipients,
            });
        }
        let me = self.me;
        let weight = body.len() as u64;
        self.outbox
            .room_for(targets.len(), weight.saturating_mul(targets.len() as u64))
            .map_err(SendError::Outbox)?;
        let seqs = self.mint_seqs(&targets).await?;
        let id = self.env.message_id();
        let now = self.env.now();
        let mut entries = Vec::with_capacity(targets.len());
        for (target, seq) in targets.iter().zip(seqs) {
            let header = Header {
                id,
                from_device: me,
                to_device: target.device,
                seq,
                kind: Kind::Data,
                ttl: opts.ttl,
            };
            let expiry = match opts.ttl {
                None => None,
                Some(ttl) => {
                    let tomb = Header {
                        id: self.env.message_id(),
                        kind: Kind::Expired,
                        ttl: None,
                        ..header.clone()
                    };
                    let tombstone = self
                        .crypto
                        .seal_for(&target.key, tomb, &[])
                        .map_err(SendError::Crypto)?;
                    Some(Expiry {
                        at: now.plus(ttl.0),
                        tombstone,
                    })
                }
            };
            let env = self
                .crypto
                .seal_for(&target.key, header, body)
                .map_err(SendError::Crypto)?;
            entries.push(OutboxEntry {
                env,
                expiry,
                next_try: now,
                attempts: 0,
                weight,
            });
        }
        let mut not_durable = None;
        for entry in &entries {
            self.outbox
                .insert(entry.clone())
                .map_err(SendError::Outbox)?;
            if let Err(why) = self.store.put(entry).await {
                not_durable.get_or_insert(why);
            }
        }
        let mut per_device = Vec::with_capacity(entries.len());
        for entry in entries {
            let key = entry.key();
            if let Some(outcome) = self.dispatch(key).await {
                per_device.push((key.0, outcome));
            }
        }
        let report = Report {
            id,
            per_device,
            skipped,
        };
        match not_durable {
            None => Ok(report),
            Some(why) => Err(SendError::NotDurable { report, why }),
        }
    }

    /// `cid`'s listed devices other than this one that verify; the others are added to
    /// `skipped`. Refused if it lists none, or none verifies.
    fn admitted(
        &mut self,
        cid: Cid,
        listing: &Listing,
        skipped: &mut Vec<(DeviceId, Unverified)>,
    ) -> Result<Vec<DeviceEntry>, SendError> {
        let me = self.me;
        let entries = &listing.devices.0;
        if !entries.iter().any(|e| e.device != me) {
            return Err(SendError::NoDevices(cid));
        }
        let verdicts = self.crypto.admit(cid, listing).map_err(SendError::Crypto)?;
        if verdicts.len() != entries.len() {
            return Err(SendError::Crypto(crate::state::CryptoError::Malformed));
        }
        let mut admitted = Vec::new();
        let mut theirs = Vec::new();
        for (entry, verdict) in entries.iter().zip(verdicts) {
            match verdict {
                _ if entry.device == me => {}
                Ok(()) => admitted.push(entry.clone()),
                Err(why) => theirs.push((entry.device, why)),
            }
        }
        if admitted.is_empty() {
            return Err(SendError::NoVerifiedDevices {
                cid,
                skipped: theirs,
            });
        }
        skipped.extend(theirs);
        Ok(admitted)
    }

    /// Assign the next seq toward each target and make it durable BEFORE any
    /// envelope exists, so a crash can never mint the same seq twice.
    async fn mint_seqs(&mut self, targets: &[DeviceEntry]) -> Result<Vec<Seq>, SendError> {
        let me = self.me;
        let floors: Vec<Seq> = targets
            .iter()
            .map(|t| self.outbox.acked(t.device))
            .collect();
        let seqs = self
            .update_account(|account| {
                targets
                    .iter()
                    .zip(&floors)
                    .map(|(t, floor)| {
                        let stored = account
                            .send_seq
                            .get(&(me, t.device))
                            .copied()
                            .unwrap_or_default();
                        // Defensive: never mint at or below what the device has
                        // already acknowledged, whatever the account says.
                        let next = stored.max(*floor).next();
                        account.send_seq.insert((me, t.device), next);
                        next
                    })
                    .collect::<Vec<_>>()
            })
            .await
            .map_err(SendError::State)?;
        Ok(seqs)
    }
}
