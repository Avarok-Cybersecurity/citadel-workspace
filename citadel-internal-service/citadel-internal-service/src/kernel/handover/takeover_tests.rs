//! When the ports are told that the accounts were taken over: by a claim that succeeds, from the
//! other agent, and before the lease is written.

use super::super::manifest::Manifest;
use super::super::manifest_store::{ManifestStore, MemoryManifest};
use super::super::side::HandoverSide;
use super::*;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{AccountRecords, LeaseHolder, LeaseIntent, WriterLease};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

const NOW: u64 = 100_000;

/// Counts what it is told, and says it could not store it if `fails`.
#[derive(Default)]
struct Told {
    times: AtomicUsize,
    fails: bool,
}

#[async_trait]
impl RecordPort for Told {
    fn owns(&self, _key: AccountRecordKey) -> bool {
        false
    }
    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(Stored::new())
    }
    async fn write(
        &self,
        _key: AccountRecordKey,
        _bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        Err(store_error("nothing is written here"))
    }
    async fn may_be_behind(&self) -> Result<(), Refusal> {
        let _before = self.times.fetch_add(1, Ordering::SeqCst);
        match self.fails {
            true => Err(store_error("the disk is full")),
            false => Ok(()),
        }
    }
}

/// The in-page agent claims the lease `holder` has until `until`: whether it got it, and who
/// holds it then.
async fn claimed(port: &Arc<Told>, holder: LeaseHolder, until: u64) -> (bool, LeaseHolder) {
    let manifest = Arc::new(MemoryManifest::default());
    let mut had = Manifest::default();
    had.lease = Some(WriterLease {
        holder,
        generation: 1,
        expires_at_ms: until,
    });
    let bytes = serde_json::to_vec(&had).unwrap();
    manifest.save(bytes).await.unwrap();
    let side = HandoverSide {
        me: InPageAgent,
        ports: vec![port.clone()],
        manifest,
    };
    let got = side.claim(NOW, 1_000).await.is_ok();
    (got, side.lease().await.unwrap().unwrap().holder)
}

#[tokio::test]
async fn taking_over_from_the_other_agent_is_told_once() {
    let port = Arc::new(Told::default());
    let done = claimed(&port, InstalledAgent, NOW - 1).await;
    assert_eq!(done, (true, InPageAgent));
    assert_eq!(port.times.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn a_lease_of_its_own_or_one_still_held_is_not_a_takeover() {
    let port = Arc::new(Told::default());
    let its_own = claimed(&port, InPageAgent, NOW - 1).await;
    assert_eq!(its_own, (true, InPageAgent));
    let held = claimed(&port, InstalledAgent, NOW + 1).await;
    assert_eq!(held, (false, InstalledAgent));
    assert_eq!(port.times.load(Ordering::SeqCst), 0);
}

/// Nothing says any more whose the accounts were once the lease is written, so the word comes
/// first: not left, the next start tries again.
#[tokio::test]
async fn without_the_word_there_is_no_takeover() {
    let port = Arc::new(Told {
        fails: true,
        ..Told::default()
    });
    let done = claimed(&port, InstalledAgent, NOW - 1).await;
    assert_eq!(done, (false, InstalledAgent));
}

fn lease_of(holder: LeaseHolder, until: u64) -> Option<WriterLease> {
    Some(WriterLease {
        holder,
        generation: 1,
        expires_at_ms: until,
    })
}

/// Any port but `Told` has no word to leave, so one is enough for `me` with `lease`.
async fn side_of(me: LeaseHolder, lease: Option<WriterLease>, port: &Arc<Told>) -> HandoverSide {
    let manifest = Arc::new(MemoryManifest::default());
    let mut had = Manifest::default();
    had.lease = lease;
    let bytes = serde_json::to_vec(&had).unwrap();
    manifest.save(bytes).await.unwrap();
    HandoverSide {
        me,
        ports: vec![port.clone()],
        manifest,
    }
}

async fn taken_from(
    holder: LeaseHolder,
    intent: LeaseIntent,
    port: &Arc<Told>,
) -> (bool, Option<WriterLease>) {
    let side = side_of(InstalledAgent, None, port).await;
    let records = AccountRecords {
        lease: lease_of(holder, NOW + 1),
        records: Vec::new(),
        removed: None,
        settled: None,
        another: None,
    };
    let done = side.import(records, intent, NOW).await.is_ok();
    (done, side.lease().await.unwrap())
}

/// The other agent went on from a copy of these accounts: what this one did after it is in no
/// record that comes back (a message its peer holds an id of, one it acknowledged).
#[tokio::test]
async fn accounts_that_come_back_from_the_other_agent_may_be_behind() {
    let take = LeaseIntent::TakeLease { ttl_ms: 1_000 };
    let port = Arc::new(Told::default());
    let (done, lease) = taken_from(InPageAgent, take, &port).await;
    assert!(done && lease.is_some_and(|l| l.holder == InstalledAgent));
    assert_eq!(port.times.load(Ordering::SeqCst), 1);

    let untold = Arc::new(Told::default());
    let _mirrored = taken_from(InPageAgent, LeaseIntent::FollowLease, &untold).await;
    let _its_own = taken_from(InstalledAgent, take, &untold).await;
    assert_eq!(untold.times.load(Ordering::SeqCst), 0);

    let port = Arc::new(Told {
        fails: true,
        ..Told::default()
    });
    assert_eq!(taken_from(InPageAgent, take, &port).await, (false, None));
}

/// Exported to be taken, not to be followed: should the other agent not say that it has them,
/// this one goes on, and the other may have begun.
#[tokio::test]
async fn an_in_page_agent_that_handed_its_accounts_over_may_be_behind() {
    for (holder, renew, told) in [
        (InPageAgent, None, 1),
        (InPageAgent, Some(1_000), 0),
        (InstalledAgent, None, 0),
    ] {
        let port = Arc::new(Told::default());
        let side = side_of(InPageAgent, lease_of(holder, NOW + 1), &port).await;
        let _records = side.export(renew, NOW).await.unwrap();
        assert_eq!(
            port.times.load(Ordering::SeqCst),
            told,
            "{holder:?} {renew:?}"
        );
    }
}

#[tokio::test]
async fn an_installed_agent_whose_lease_ran_out_was_away() {
    for (lease, told) in [
        (lease_of(InstalledAgent, NOW), 1),
        (lease_of(InstalledAgent, NOW + 1), 0),
        (lease_of(InPageAgent, NOW + 1), 1),
        (None, 0),
    ] {
        let port = Arc::new(Told::default());
        let side = side_of(InstalledAgent, lease, &port).await;
        side.was_away(NOW).await.unwrap();
        assert_eq!(port.times.load(Ordering::SeqCst), told, "{lease:?}");
    }
    let port = Arc::new(Told::default());
    let side = side_of(InstalledAgent, None, &port).await;
    side.manifest.save(b"torn".to_vec()).await.unwrap();
    side.was_away(NOW).await.unwrap();
    assert_eq!(port.times.load(Ordering::SeqCst), 1, "no telling");
}
