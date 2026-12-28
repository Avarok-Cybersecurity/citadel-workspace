//! The writer lease: which agent may write the accounts (docs/AGENT-HANDOVER.md §2). Pure.

use citadel_internal_service_types::{LeaseHolder, WriterLease};

fn generation(lease: Option<WriterLease>) -> u64 {
    lease.map_or(0, |lease| lease.generation)
}

/// The generation `me` takes a lease at: above every one known, and from the clock, which the
/// agents of one computer share. Counted alone it would say nothing between two leases taken
/// without knowledge of each other, as where an agent takes the accounts and the page never
/// hears that it did, or where two browsers do: what was written under one would pass for the
/// same write as, or a later one than, what was written under the other. The installed agent's
/// are odd and the in-page agent's even, so no two are equal.
fn next_generation(known: u64, me: LeaseHolder, now_ms: u64) -> u64 {
    let after = known.saturating_add(1).max(now_ms);
    let mine = match me {
        LeaseHolder::InstalledAgent => 1,
        LeaseHolder::InPageAgent => 0,
    };
    match after % 2 == mine {
        true => after,
        false => after.checked_add(1).unwrap_or(after - 1),
    }
}

/// How long the installed agent lets one request make its lease last. The asker names the time, and
/// too short a one would end the lease at once, too long a one keep every browser from ever going
/// on alone. A page asks for 30 seconds, and again every ten.
const LASTS_MS: std::ops::RangeInclusive<u64> = 30_000..=120_000;

pub(crate) fn lasting(asked_ms: u64) -> u64 {
    asked_ms.clamp(*LASTS_MS.start(), *LASTS_MS.end())
}

/// How far ahead of this agent's clock another's lease may be: they share the computer's, which
/// may have been set back between the two.
const AHEAD_MS: u64 = 366 * 24 * 60 * 60 * 1_000;

/// Whether an agent of this computer can have taken `lease`. What is written after one is numbered
/// above it, so one past every number would leave nothing to be newer than.
pub(crate) fn possible(lease: WriterLease, now_ms: u64) -> bool {
    lease.generation <= now_ms.saturating_add(AHEAD_MS)
}

/// `me` starts as the writer by itself (the in-page agent starting as the active agent).
/// Refused, with the lease in the way, while another holder's lease is unexpired.
pub(crate) fn claim(
    known: Option<WriterLease>,
    me: LeaseHolder,
    now_ms: u64,
    ttl_ms: u64,
) -> Result<WriterLease, WriterLease> {
    match known {
        Some(held) if held.holder != me && held.expires_at_ms > now_ms => Err(held),
        _ => Ok(WriterLease {
            holder: me,
            generation: next_generation(generation(known), me, now_ms),
            expires_at_ms: now_ms.saturating_add(ttl_ms),
        }),
    }
}

/// `me` takes the lease a page hands it. The giver consents, so nothing is refused, and the
/// new generation is above both sides' so every write after it is newer than any before.
pub(crate) fn hand_over(
    known: Option<WriterLease>,
    incoming: Option<WriterLease>,
    me: LeaseHolder,
    now_ms: u64,
    ttl_ms: u64,
) -> WriterLease {
    WriterLease {
        holder: me,
        generation: next_generation(generation(known).max(generation(incoming)), me, now_ms),
        expires_at_ms: now_ms.saturating_add(ttl_ms),
    }
}

/// The lease `me` held before it restarted, at a generation taken from the clock: what it writes
/// from here on is newer than anything a browser that took the accounts in its absence wrote,
/// and what it wrote before is stamped under the old generation first (`HandoverSide::restarted`).
pub(crate) fn restarted(held: WriterLease, me: LeaseHolder, now_ms: u64) -> WriterLease {
    WriterLease {
        generation: next_generation(held.generation, me, now_ms),
        ..held
    }
}

/// The lease extended from now, when `me` holds it; `None` when it is not `me`'s to extend.
pub(crate) fn renew(
    known: Option<WriterLease>,
    me: LeaseHolder,
    now_ms: u64,
    ttl_ms: u64,
) -> Option<WriterLease> {
    known
        .filter(|lease| lease.holder == me)
        .map(|lease| WriterLease {
            expires_at_ms: now_ms.saturating_add(ttl_ms),
            ..lease
        })
}

/// `me` records the writer's lease as a follower (a mirror). A newer generation is followed even
/// over `me`'s own lease: it was taken by a handover `me`'s page made, or after `me`'s lapsed.
/// Refused, with the lease in the way, when the incoming one is older than the one known, or
/// is the same generation held by another agent: following either would make two writers.
pub(crate) fn follow(
    known: Option<WriterLease>,
    incoming: WriterLease,
) -> Result<WriterLease, WriterLease> {
    match known {
        Some(newer) if newer.generation > incoming.generation => Err(newer),
        Some(same) if same.generation == incoming.generation && same.holder != incoming.holder => {
            Err(same)
        }
        _ => Ok(incoming),
    }
}

/// The lease generation `me` writes under, or `None` when another agent is the writer. With no
/// lease known (an install from before handover existed) the side is the only writer there has
/// been, at generation 0, below any lease ever taken.
pub(crate) fn writing_generation(known: Option<WriterLease>, me: LeaseHolder) -> Option<u64> {
    match known {
        None => Some(0),
        Some(lease) if lease.holder == me => Some(lease.generation),
        Some(_) => None,
    }
}

#[cfg(test)]
#[path = "lease_tests.rs"]
mod tests;
