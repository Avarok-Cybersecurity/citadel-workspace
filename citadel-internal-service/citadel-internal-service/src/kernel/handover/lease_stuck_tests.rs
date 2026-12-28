//! The stuck state behind "not being copied to this browser" on every reload: the browser's
//! standby knows a NEWER lease than the installed agent holds. Generations come from the clock and
//! a renewal keeps its generation, so once the browser's own agent has claimed the accounts while
//! the installed agent was away, an installed agent that comes back and goes on renewing its old
//! lease is refused by the standby on every mirror, for good.
//!
//! The way out is the page's (the UI's mobile-onboarding/lease-recovery.ts): a hand-over from the
//! standby, so the installed agent takes a lease above both and what the browser's agent wrote
//! goes with it. These hold the rules that recovery stands on.

use super::super::tests::{held, put, side, ALICE, TTL};
use super::*;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};

const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };

async fn mirror(agent: &HandoverSide, standby: &HandoverSide, now_ms: u64) -> Result<(), Refusal> {
    let records = agent.export(Some(TTL), now_ms).await?;
    standby
        .import(records, LeaseIntent::FollowLease, now_ms)
        .await
        .map(drop)
}

/// The installed agent took its lease at 1 s and was mirrored; it went away, its lease lapsed, and
/// at 100 s the browser's own agent claimed the accounts and wrote to one. The installed agent is
/// back and has taken no new lease.
async fn stuck() -> (
    HandoverSide,
    Arc<super::super::tests::MapPort>,
    HandoverSide,
) {
    let (agent, agent_store) = side(InstalledAgent);
    let nothing = AccountRecords {
        lease: None,
        records: vec![],
        removed: None,
        settled: None,
        another: None,
    };
    let _taken = agent.import(nothing, TAKE, 1_000).await.unwrap();
    let (browser, browser_store) = side(InPageAgent);
    mirror(&agent, &browser, 2_000).await.unwrap();

    let claimed = browser.claim(100_000, TTL).await.unwrap();
    assert!(claimed.generation > agent.lease().await.unwrap().unwrap().generation);
    put(&browser_store, ALICE, b"what the browser's agent wrote");
    (agent, agent_store, browser)
}

#[tokio::test]
async fn a_standby_that_knows_a_newer_lease_refuses_every_mirror_of_the_older_one() {
    let (agent, _agent_store, browser) = stuck().await;
    for now_ms in [200_000, 210_000, 86_400_000] {
        let refused = mirror(&agent, &browser, now_ms).await.unwrap_err();
        assert_eq!(refused.0, HandoverRefusal::LeaseHeld);
        assert!(refused.1.contains("cannot follow past"), "{}", refused.1);
    }
}

/// Control: leave the hand-over out, and the mirror after it is refused as the test above shows.
#[tokio::test]
async fn a_hand_over_from_the_standby_puts_the_agent_above_both_and_mirrors_land_again() {
    let (agent, agent_store, browser) = stuck().await;
    let known = browser.lease().await.unwrap().unwrap();

    let handed = browser.export(None, 200_000).await.unwrap();
    let (taken, written) = agent.import(handed, TAKE, 200_000).await.unwrap();

    assert!(taken.generation > known.generation, "above the browser's");
    assert_eq!(
        written,
        vec![ALICE],
        "what the browser's agent wrote is not dropped"
    );
    assert_eq!(
        held(&agent_store, ALICE).as_deref(),
        Some(&b"what the browser's agent wrote"[..])
    );
    mirror(&agent, &browser, 201_000).await.unwrap();
    assert_eq!(
        browser.lease().await.unwrap().unwrap().holder,
        InstalledAgent
    );
    mirror(&agent, &browser, 211_000).await.unwrap();
}

/// Where the standby only ever followed (its newer lease is the installed agent's own, from a
/// manifest the agent no longer has), a take that carries nothing is enough.
#[tokio::test]
async fn a_take_that_carries_nothing_is_above_the_lease_it_is_given() {
    let (agent, _agent_store) = side(InstalledAgent);
    let nothing = AccountRecords {
        lease: None,
        records: vec![],
        removed: None,
        settled: None,
        another: None,
    };
    let old = agent.import(nothing, TAKE, 1_000).await.unwrap().0;
    let newer = WriterLease {
        holder: InstalledAgent,
        generation: old.generation + 1_000_000,
        expires_at_ms: 0,
    };
    let (standby, _standby_store) = side(InPageAgent);
    let _followed = standby
        .import(
            AccountRecords {
                lease: Some(newer),
                records: vec![],
                removed: None,
                settled: None,
                another: None,
            },
            LeaseIntent::FollowLease,
            2_000,
        )
        .await
        .unwrap();
    assert!(mirror(&agent, &standby, 3_000).await.is_err(), "stuck");

    let given = AccountRecords {
        lease: Some(newer),
        records: vec![],
        removed: None,
        settled: None,
        another: None,
    };
    let (taken, _written) = agent.import(given, TAKE, 4_000).await.unwrap();
    assert!(taken.generation > newer.generation);
    mirror(&agent, &standby, 5_000).await.unwrap();
}
