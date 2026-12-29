//! What the helper does on start, before accepting a connection (12.3).

use citadel_vpn::OnAgentGone;

use crate::core::journal::{Journal, State};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Recovery {
    /// No journal: nothing was changed.
    Clean,
    /// A journal that cannot be read: a block that is there stays until a person turns it off.
    Unreadable,
    /// Keep the blocking rules.
    Hold,
    /// An apply begun over a hold did not finish: take back its steps and return to that hold.
    BackToHold,
    /// Undo every step begun, newest first.
    Restore,
}

pub fn recovery(journal: Result<Option<Journal>, String>) -> Recovery {
    let journal = match journal {
        Ok(None) => return Recovery::Clean,
        Ok(Some(j)) => j,
        Err(_) => return Recovery::Unreadable,
    };
    match (&journal.state, journal.apply.plan.on_agent_gone) {
        // Asked off: never held, whatever it was begun over.
        (State::Stopping, _) => Recovery::Restore,
        (State::Applying, _) if journal.over.is_some() => Recovery::BackToHold,
        // The agent may be alive and about to connect again, so its setting for its own end is
        // not asked: a helper that restarts never opens the network by itself.
        (State::Blocked | State::Holding, _) => Recovery::Hold,
        // The helper died while the tunnel was up or being built: the agent's connection died
        // with it, so the Plan's choice for a vanished agent applies.
        (State::Up | State::Applying, OnAgentGone::Hold) => Recovery::Hold,
        (State::Up | State::Applying, OnAgentGone::Restore) => Recovery::Restore,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::route::Gateways;
    use crate::test_plan::{apply, plan_with};
    use OnAgentGone::{Hold, Restore};

    fn journal(gone: OnAgentGone, state: State) -> Journal {
        Journal {
            state,
            ..Journal::new(apply(plan_with(gone, false)), Gateways::default())
        }
    }

    #[test]
    fn each_journal_has_one_answer() {
        assert_eq!(recovery(Ok(None)), Recovery::Clean);
        assert_eq!(recovery(Err("x".into())), Recovery::Unreadable);
        for (gone, state, want) in [
            (Hold, State::Applying, Recovery::Hold),
            (Hold, State::Up, Recovery::Hold),
            (Restore, State::Applying, Recovery::Restore),
            (Restore, State::Up, Recovery::Restore),
            (Hold, State::Holding, Recovery::Hold),
            (Restore, State::Holding, Recovery::Hold),
            (Hold, State::Blocked, Recovery::Hold),
            (Restore, State::Blocked, Recovery::Hold),
            (Hold, State::Stopping, Recovery::Restore),
            (Restore, State::Stopping, Recovery::Restore),
        ] {
            let why = format!("{gone:?} {state:?}");
            assert_eq!(recovery(Ok(Some(journal(gone, state)))), want, "{why}");
        }
    }

    #[test]
    fn a_journal_round_trips_and_a_foreign_one_is_refused() {
        let j = journal(Hold, State::Up);
        assert_eq!(Journal::decode(&j.encode()), Ok(j.clone()));
        let mut newer = j.clone();
        newer.version += 1;
        assert!(Journal::decode(&newer.encode()).is_err());
        let mut over = j;
        over.begun = 99;
        assert!(Journal::decode(&over.encode()).is_err());
    }
}
