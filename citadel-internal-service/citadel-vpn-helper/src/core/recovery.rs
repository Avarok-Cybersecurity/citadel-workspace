//! What the helper does on start, before accepting a connection (12.3), and when a hold ends.

use std::time::Duration;

use citadel_vpn::OnAgentGone;

use crate::core::journal::{Journal, State};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Recovery {
    /// No journal: nothing was changed.
    Clean,
    /// A journal that cannot be read: remove what is ours by name (the table, the anchor).
    Unreadable,
    /// Keep the blocking rules for this long more, then restore.
    Hold(Duration),
    /// An apply begun over a hold did not finish: take back its steps and return to that hold,
    /// which has this long left.
    BackToHold(Duration),
    /// Undo every step begun, newest first.
    Restore,
}

/// How long a hold that began at `since` has left at `now`; none once it ran out, or if the clock
/// went backwards past its start (a machine is never left blocked on a clock it cannot trust).
pub fn hold_left(since: u64, limit_secs: u32, now: u64) -> Option<Duration> {
    let end = since.saturating_add(u64::from(limit_secs));
    (since <= now && now < end).then(|| Duration::from_secs(end - now))
}

pub fn recovery(journal: Result<Option<Journal>, String>, now: u64) -> Recovery {
    let journal = match journal {
        Ok(None) => return Recovery::Clean,
        Ok(Some(j)) => j,
        Err(_) => return Recovery::Unreadable,
    };
    if let Some(held) = &journal.over {
        // A block its agent kept starts its clock now: that agent went with the helper.
        let since = held.held_since().unwrap_or(now);
        return match hold_left(since, held.apply.hold_limit_secs, now) {
            Some(left) => Recovery::BackToHold(left),
            None => Recovery::Restore,
        };
    }
    let limit = journal.apply.hold_limit_secs;
    match (&journal.state, journal.apply.plan.on_agent_gone) {
        (State::Holding { since_unix }, _) => match hold_left(*since_unix, limit, now) {
            Some(left) => Recovery::Hold(left),
            None => Recovery::Restore,
        },
        (State::Stopping, _) => Recovery::Restore,
        // The agent may be alive and about to connect again, so its setting for its own end is
        // not asked: a helper that restarts never opens the network by itself.
        (State::Blocked, _) => Recovery::Hold(Duration::from_secs(u64::from(limit))),
        // The helper died while the tunnel was up or being built: the agent's connection died
        // with it, so the Plan's choice for a vanished agent applies, from now.
        (_, OnAgentGone::Hold) => Recovery::Hold(Duration::from_secs(u64::from(limit))),
        (_, OnAgentGone::Restore) => Recovery::Restore,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::route::Gateways;
    use citadel_vpn_helper_client::wire::Apply;

    fn journal(gone: OnAgentGone, state: State) -> Journal {
        let mut plan = crate::test_plan::plan();
        plan.on_agent_gone = gone;
        let apply = Apply {
            plan,
            carriers: vec![],
            hold_limit_secs: 300,
        };
        Journal {
            state,
            ..Journal::new(apply, Gateways::default())
        }
    }

    #[test]
    fn each_journal_has_one_answer() {
        assert_eq!(recovery(Ok(None), 10), Recovery::Clean);
        assert_eq!(recovery(Err("x".into()), 10), Recovery::Unreadable);
        let up = |g| Ok(Some(journal(g, State::Up)));
        assert_eq!(recovery(up(OnAgentGone::Restore), 10), Recovery::Restore);
        let stopping = Ok(Some(journal(OnAgentGone::Hold, State::Stopping)));
        assert_eq!(
            recovery(stopping, 10),
            Recovery::Restore,
            "asked off, never held"
        );
        assert_eq!(
            recovery(up(OnAgentGone::Hold), 10),
            Recovery::Hold(Duration::from_secs(300))
        );
        let held = |since| {
            Ok(Some(journal(
                OnAgentGone::Hold,
                State::Holding { since_unix: since },
            )))
        };
        assert_eq!(
            recovery(held(1000), 1100),
            Recovery::Hold(Duration::from_secs(200))
        );
        assert_eq!(recovery(held(1000), 1300), Recovery::Restore, "ran out");
        assert_eq!(
            recovery(held(1000), 999),
            Recovery::Restore,
            "clock went back"
        );
    }

    #[test]
    fn a_journal_round_trips_and_a_foreign_one_is_refused() {
        let j = journal(OnAgentGone::Hold, State::Up);
        assert_eq!(Journal::decode(&j.encode()), Ok(j.clone()));
        let mut newer = j.clone();
        newer.version += 1;
        assert!(Journal::decode(&newer.encode()).is_err());
        let mut over = j;
        over.begun = 99;
        assert!(Journal::decode(&over.encode()).is_err());
    }
}
