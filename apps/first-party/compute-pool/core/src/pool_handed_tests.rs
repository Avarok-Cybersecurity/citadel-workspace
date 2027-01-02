use super::super::{Action, Outcome, Pool, Record, CHUNKS};
use super::*;
use crate::jobs::{self, Job, JobResult};
use crate::limits::CLAIM_WINDOW_MS;
use crate::wire::{Assignment, PoolMsg};
use citadel_app_sdk_types::calls::work::{WORK_MAX_PER_S, WORK_MAX_UNITS};

const JOB: Job = Job::Primes { lo: 0, hi: 80_000 };

fn reports(actions: &[Action]) -> Vec<Vec<WorkUnit>> {
    let units = |a: &Action| match a {
        Action::Report(units) => Some(units.clone()),
        _ => None,
    };
    actions.iter().filter_map(units).collect()
}

fn saved(actions: &[Action]) -> Record {
    let Some(Action::Save(record)) = actions.last() else {
        panic!("{actions:?}")
    };
    record.clone()
}

/// alice's job, claimed by these members, and what was said as the window closed.
fn handed(alice: &mut Pool, to: &[&str]) -> (Assignment, Vec<Action>) {
    let started = alice.run(JOB).unwrap();
    let waiting = &reports(&started)[0];
    assert_eq!(waiting.len(), CHUNKS as usize);
    assert!(waiting.iter().all(|u| u.step == WorkStep::Waiting));
    let job_id = alice.running.as_ref().unwrap().assignment.job_id;
    for who in to {
        alice.on_msg(who, PoolMsg::Claim { job_id });
    }
    let out = alice.tick(CLAIM_WINDOW_MS);
    (alice.running.as_ref().unwrap().assignment.clone(), out)
}

fn of(a: &Assignment, who: &str) -> Vec<u32> {
    let theirs = |(at, i): &(String, u32)| (at == who).then_some(*i);
    a.assign.iter().filter_map(theirs).collect()
}

#[test]
fn every_chunk_is_reported_from_waiting_to_back_and_one_is_checked() {
    let mut alice = Pool::new("alice", 4);
    let (a, out) = handed(&mut alice, &["bob", "carol"]);
    let sent = &reports(&out)[0];
    let whole = encode(&a).len() as u32;
    for who in ["bob", "carol"] {
        let bytes = |u: &WorkUnit| match &u.step {
            WorkStep::Sent {
                to: WorkHost::Member { username },
                bytes,
            } if username == who => Some(*bytes),
            _ => None,
        };
        let theirs: Vec<u32> = sent.iter().filter_map(bytes).collect();
        assert_eq!(
            (theirs.len(), theirs.iter().sum::<u32>()),
            (4, whole),
            "{who}"
        );
    }
    for who in ["bob", "carol"] {
        let results = work(who, &a).unwrap();
        let size = encode(&results).len() as u32;
        let back = reports(&alice.answered(who, Ok(results), Via::P2p)).remove(0);
        let bytes = back.iter().map(|u| match u.step {
            WorkStep::Back { bytes } => bytes,
            _ => panic!("{u:?}"),
        });
        assert_eq!(bytes.sum::<u32>(), size);
        let ids: Vec<u32> = back.iter().map(|u| u.id).collect();
        assert_eq!(
            ids,
            of(&a, who).iter().map(|i| unit(1, *i)).collect::<Vec<_>>()
        );
    }
    let last = reports(&alice.finish());
    let [WorkUnit {
        step: WorkStep::Checked { right: true },
        ..
    }] = last[0][..]
    else {
        panic!("{last:?}")
    };
}

#[test]
fn a_chunk_without_an_answer_is_lost_and_then_done_here() {
    let mut alice = Pool::new("alice", 4);
    let (a, _) = handed(&mut alice, &["bob", "carol"]);
    alice.answered("bob", Ok(work("bob", &a).unwrap()), Via::P2p);
    let lost = reports(&alice.answered("carol", Err("NoHost".into()), Via::Relay)).remove(0);
    assert_eq!(lost.len(), 4);
    assert!(lost.iter().all(|u| u.step == WorkStep::Lost));
    let last = reports(&alice.finish()).remove(0);
    let here: Vec<u32> = (last.iter().filter(|u| u.step == WorkStep::Here))
        .map(|u| u.id)
        .collect();
    assert_eq!(here, lost.iter().map(|u| u.id).collect::<Vec<_>>());
}

#[test]
fn with_nobody_there_every_chunk_is_done_here() {
    let mut solo = Pool::new("solo", 1);
    let _ = solo.run(JOB).unwrap();
    let out = reports(&solo.tick(CLAIM_WINDOW_MS));
    assert_eq!((out.len(), out[0].len()), (1, CHUNKS as usize));
    assert!(out[0].iter().all(|u| u.step == WorkStep::Here));
}

#[test]
fn chunks_taken_back_are_done_here_and_a_late_answer_for_them_is_not_used() {
    let mut alice = Pool::new("alice", 4);
    let (a, _) = handed(&mut alice, &["bob", "carol"]);
    let carols: Vec<u32> = of(&a, "carol").iter().map(|i| unit(1, *i)).collect();
    let out = alice.stop(&carols);
    assert!(reports(&out)[0].iter().all(|u| u.step == WorkStep::Here));
    assert!(!out.contains(&Action::StopWaiting), "bob is still at it");
    assert!(alice.stop(&carols).is_empty(), "taken once");
    let wrong = of(&a, "carol")
        .into_iter()
        .map(|i| (i, JobResult::Primes { count: 0 }));
    let late = alice.answered("carol", Ok(wrong.collect()), Via::P2p);
    assert!(reports(&late).is_empty());
    alice.answered("bob", Ok(work("bob", &a).unwrap()), Via::P2p);
    let out = alice.finish();
    assert!(
        !reports(&out)
            .concat()
            .iter()
            .any(|u| u.step == WorkStep::Here),
        "said already"
    );
    let record = saved(&out);
    assert_eq!(record.result, jobs::run(&JOB).unwrap());
    assert_eq!(record.helpers, ["bob"]);
    assert_eq!(record.outcome(), Outcome::Verified);
}

#[test]
fn with_every_chunk_taken_back_nobody_is_waited_for() {
    let mut alice = Pool::new("alice", 4);
    let (a, _) = handed(&mut alice, &["bob", "carol"]);
    alice.answered("bob", Ok(work("bob", &a).unwrap()), Via::P2p);
    let all: Vec<u32> = (0..CHUNKS).map(|i| unit(1, i)).collect();
    let out = alice.stop(&all);
    assert_eq!(reports(&out)[0].len(), 4, "bob's are back");
    assert_eq!(out.last(), Some(&Action::StopWaiting));
    assert_eq!(saved(&alice.finish()).result, jobs::run(&JOB).unwrap());
    assert!(alice.stop(&all).is_empty(), "the job is over");
}

#[test]
fn a_member_cannot_answer_for_another() {
    let mut alice = Pool::new("alice", 4);
    let (a, _) = handed(&mut alice, &["bob", "carol"]);
    let forged = (0..CHUNKS).map(|i| (i, JobResult::Primes { count: 0 }));
    alice.answered("bob", Ok(forged.collect()), Via::P2p);
    alice.answered("carol", Ok(work("carol", &a).unwrap()), Via::P2p);
    let r = alice.running.as_ref().unwrap();
    for i in of(&a, "carol") {
        assert_eq!(r.answers[&i].0, "carol");
    }
}

/// The host refuses more than `WORK_MAX_PER_S` reports in a second, and would miss a step.
#[test]
fn a_job_reports_no_oftener_than_the_host_hears_and_no_number_comes_twice() {
    let members: Vec<String> = (0..20).map(|i| alloc::format!("m{i:02}")).collect();
    let names: Vec<&str> = members.iter().map(String::as_str).collect();
    let mut alice = Pool::new("alice", 4);
    let mut seen: Vec<u32> = Vec::new();
    for _ in 0..3 {
        let (a, out) = handed(&mut alice, &names);
        let mut said = reports(&out);
        for who in &names {
            said.extend(reports(&alice.answered(
                who,
                work(who, &a).map_err(|e| alloc::format!("{e:?}")),
                Via::P2p,
            )));
        }
        said.extend(reports(&alice.finish()));
        assert!(
            said.len() <= WORK_MAX_PER_S as usize,
            "{} reports",
            said.len()
        );
        assert!(said.iter().all(|units| units.len() <= WORK_MAX_UNITS));
        seen.extend(said[0].iter().map(|u| u.id));
    }
    let all = seen.len();
    seen.sort_unstable();
    seen.dedup();
    assert_eq!((seen.len(), all), (all, 3 * CHUNKS as usize));
}
