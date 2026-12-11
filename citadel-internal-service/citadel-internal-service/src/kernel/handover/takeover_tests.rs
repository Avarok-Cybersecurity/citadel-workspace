//! When the ports are told that the accounts were taken over: by a claim that succeeds, from the
//! other agent, and before the lease is written.

use super::super::manifest::Manifest;
use super::super::manifest_store::{ManifestStore, MemoryManifest};
use super::super::side::HandoverSide;
use super::*;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{LeaseHolder, WriterLease};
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
    async fn taken_over(&self) -> Result<(), Refusal> {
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
