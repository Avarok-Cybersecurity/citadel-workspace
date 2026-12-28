//! What a sign-out leaves in the manifest, and what a browser's copy of the session is then
//! weighed as.

use super::super::manifest::{digest, RecordDigest};
use super::super::manifest_store::MemoryManifest;
use super::super::ports::{RecordPort, Stored};
use super::super::roots_support::TTL;
use super::*;
use async_trait::async_trait;
use citadel_internal_service_types::{AccountRecord, RecordGeneration, WriterLease};
use std::collections::BTreeSet;
use std::sync::Arc;

const ALICE: u64 = 7;
const KEY: AccountRecordKey = AccountRecordKey::KeptSession { cid: ALICE };

/// The sessions that are signed in.
struct Live(BTreeSet<u64>);

#[async_trait]
impl RecordPort for Live {
    fn owns(&self, key: AccountRecordKey) -> bool {
        key == KEY
    }
    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(Stored::new())
    }
    fn signed_in(&self) -> BTreeSet<u64> {
        self.0.clone()
    }
    async fn write(
        &self,
        _key: AccountRecordKey,
        _bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        Err(super::super::ports::store_error("nothing is written here"))
    }
}

fn at(lease: u64, seq: u64) -> RecordGeneration {
    RecordGeneration { lease, seq }
}

fn copy(generation: RecordGeneration) -> AccountRecord {
    AccountRecord {
        key: KEY,
        generation,
        bytes: Some(b"kept".to_vec()),
    }
}

/// An agent that has given a copy at (5, 2), under a lease of `holder`, with `live` signed in.
async fn agent(holder: LeaseHolder, live: &[u64]) -> HandoverSide {
    let side = HandoverSide {
        me: LeaseHolder::InstalledAgent,
        ports: vec![Arc::new(Live(live.iter().copied().collect()))],
        manifest: Arc::new(MemoryManifest::default()),
    };
    let mut manifest = Manifest::default();
    manifest.lease = Some(WriterLease {
        holder,
        generation: 9,
        expires_at_ms: TTL,
    });
    manifest.written(KEY, at(5, 2), digest(Some(b"kept")));
    side.save(&manifest).await.unwrap();
    side
}

async fn takes(side: &HandoverSide, generation: RecordGeneration) -> bool {
    let manifest = side.manifest().await.unwrap();
    !manifest
        .newer(&[copy(generation)], &Stored::new())
        .is_empty()
}

#[tokio::test]
async fn a_copy_of_a_session_is_taken_until_it_is_signed_out() {
    let side = agent(LeaseHolder::InstalledAgent, &[]).await;
    assert!(takes(&side, at(5, 2)).await, "lost with a restart");
    side.stamp_sign_out(&[ALICE]).await.unwrap();
    assert!(!takes(&side, at(5, 2)).await);
    assert!(!takes(&side, at(9, 0)).await);
}

#[tokio::test]
async fn it_ends_where_the_browser_is_the_writer_and_what_the_browser_wrote_since_is_newer() {
    let side = agent(LeaseHolder::InPageAgent, &[]).await;
    side.stamp_sign_out(&[ALICE]).await.unwrap();
    assert!(!takes(&side, at(5, 2)).await);
    assert!(takes(&side, at(9, 1)).await);
}

#[tokio::test]
async fn one_that_signed_in_again_meanwhile_is_not_marked() {
    let side = agent(LeaseHolder::InstalledAgent, &[ALICE]).await;
    side.stamp_sign_out(&[ALICE]).await.unwrap();
    assert!(takes(&side, at(5, 2)).await);
}
