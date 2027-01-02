//! Which chunks of the job are at which member, and the report of it that the app passes to its
//! host (`work.report`), for the person's Task Manager. A person may take chunks back from a
//! member: nothing more is accepted from there for them, and `finish` computes them here.

use super::{Action, Pool, CHUNKS};
use crate::wire::{work, ChunkResults};
use alloc::collections::BTreeMap;
use alloc::string::String;
use alloc::vec::Vec;
use citadel_app_sdk_types::calls::{Via, WorkHost, WorkStep, WorkUnit};
use citadel_app_sdk_types::encode;

/// The chunks that were given to a member and have no answer yet.
#[derive(Default)]
pub(super) struct Handed {
    at: BTreeMap<u32, String>,
    back: Vec<u32>,
}

impl Handed {
    /// The chunks still at `who`, which now has none.
    fn leave(&mut self, who: &str) -> Vec<u32> {
        let (theirs, others) = core::mem::take(&mut self.at)
            .into_iter()
            .partition(|(_, at)| at == who);
        self.at = others;
        BTreeMap::into_keys(theirs).collect()
    }

    /// Whether the person took this chunk back: it is reported already.
    pub(super) fn is_back(&self, chunk: u32) -> bool {
        self.back.contains(&chunk)
    }
}

/// The number of a chunk of this member's `seq`th job, never used twice while the app runs.
pub(super) fn unit(seq: u32, chunk: u32) -> u32 {
    seq.wrapping_mul(CHUNKS).wrapping_add(chunk)
}

pub(super) fn report(seq: u32, steps: impl IntoIterator<Item = (u32, WorkStep)>) -> Option<Action> {
    let units: Vec<WorkUnit> = steps
        .into_iter()
        .map(|(chunk, step)| WorkUnit {
            id: unit(seq, chunk),
            step,
        })
        .collect();
    (!units.is_empty()).then_some(Action::Report(units))
}

/// `bytes` over `n` chunks that travelled together: whole numbers that come to all of them.
fn shared(bytes: usize, n: usize) -> impl Iterator<Item = u32> {
    let (bytes, n) = (bytes as u32, n.max(1) as u32);
    (0..n).map(move |i| bytes / n + u32::from(i < bytes % n))
}

impl Pool {
    /// Hand the chunks out round-robin to the claimants; with none, this member does them all.
    pub(super) fn dispatch(&mut self) -> Vec<Action> {
        let (me, now, seq) = (self.me.clone(), self.now_ms, self.seq);
        let Some(r) = self.running.as_mut() else {
            return Vec::new();
        };
        (r.claim_left_ms, r.dispatched_ms) = (None, now);
        let workers: Vec<String> = r.claimants.iter().cloned().collect();
        let pick = |i: u32| workers.get(i as usize % workers.len().max(1)).cloned();
        r.assignment.assign = (0..r.assignment.chunks)
            .map(|i| (pick(i).unwrap_or_else(|| me.clone()), i))
            .collect();
        if workers.is_empty() {
            let mine = work(&me, &r.assignment).unwrap_or_default();
            let mut out = self.answered(&me, Ok(mine), Via::Relay);
            out.extend(self.finish());
            return out;
        }
        r.handed.at = r
            .assignment
            .assign
            .iter()
            .map(|(who, i)| (*i, who.clone()))
            .collect();
        let size = encode(&r.assignment).len();
        // Each member is sent the whole assignment: its size, over the chunks that member has.
        let sent = workers.iter().flat_map(|who| {
            let theirs: Vec<u32> = (r.assignment.assign.iter())
                .filter_map(|(at, i)| (at == who).then_some(*i))
                .collect();
            let to = WorkHost::Member {
                username: who.clone(),
            };
            let bytes = shared(size, theirs.len());
            (theirs.into_iter().zip(bytes)).map(move |(i, bytes)| {
                (
                    i,
                    WorkStep::Sent {
                        to: to.clone(),
                        bytes,
                    },
                )
            })
        });
        let mut out = Vec::from_iter(report(seq, sent));
        out.push(Action::Fanout {
            targets: workers,
            assignment: r.assignment.clone(),
        });
        out
    }

    /// What `who` answered of the chunks it still had, and the report of that. Anything else in
    /// an answer was given to another member or taken back, and is not used.
    pub(super) fn handed_back(
        &mut self,
        who: &str,
        mut results: ChunkResults,
    ) -> (ChunkResults, Option<Action>) {
        let (seq, size) = (self.seq, encode(&results).len());
        let Some(r) = self.running.as_mut() else {
            return (Vec::new(), None);
        };
        let theirs = r.handed.leave(who);
        results.retain(|(i, _)| theirs.contains(i));
        let mut bytes = shared(size, results.len());
        let steps = theirs.into_iter().map(|i| {
            let here = results.iter().any(|(k, _)| *k == i);
            let back = here.then(|| bytes.next()).flatten();
            (
                i,
                back.map_or(WorkStep::Lost, |bytes| WorkStep::Back { bytes }),
            )
        });
        let report = report(seq, steps.collect::<Vec<_>>());
        (results, report)
    }

    /// The person took these units back. With no other chunk out, there is nothing to wait for.
    pub fn stop(&mut self, units: &[u32]) -> Vec<Action> {
        let seq = self.seq;
        let Some(r) = self.running.as_mut() else {
            return Vec::new();
        };
        let taken: Vec<u32> = (0..CHUNKS)
            .filter(|i| units.contains(&unit(seq, *i)) && r.handed.at.remove(i).is_some())
            .collect();
        r.handed.back.extend(&taken);
        let nothing_out = r.handed.at.is_empty();
        let mut out = Vec::from_iter(report(seq, taken.into_iter().map(|i| (i, WorkStep::Here))));
        if nothing_out && !out.is_empty() {
            out.push(Action::StopWaiting);
        }
        out
    }
}

#[cfg(test)]
#[path = "pool_handed_tests.rs"]
mod tests;
