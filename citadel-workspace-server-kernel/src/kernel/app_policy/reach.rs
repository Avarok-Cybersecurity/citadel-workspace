//! What a workspace's rules leave of an app for one person. An app they may not run is left with
//! nothing at all; one they may keeps what it requires, and of the rest what is allowed.

use super::effects::Person;
use super::resolve::grown;
use citadel_workspace_types::app_grant::AppGrant;
use citadel_workspace_types::app_needs::{grants_of_entry, AppNeeds};
use citadel_workspace_types::app_policy::AppPolicy;
use citadel_workspace_types::app_policy_answers::AppForMe;
use citadel_workspace_types::app_policy_decide::RulesFor;
use citadel_workspace_types::apps::Capability;
use citadel_workspace_types::apps_install::AppsRefusal;
use std::collections::BTreeSet;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppReach {
    /// Of what the app asks for, what the person is allowed; empty when it does not run.
    allowed: BTreeSet<AppGrant>,
    /// Why it does not run, if it does not.
    stopped: Option<AppsRefusal>,
}

/// Why an app that is missing `grant` does not run. The app's own identity is `Unavailable`, as
/// an app the person cannot see is.
fn refusal_for(grant: &AppGrant) -> AppsRefusal {
    grant.capability().map_or(
        AppsRefusal::Unavailable,
        AppsRefusal::CapabilityNotGrantable,
    )
}

/// `person`'s own answer about an app asking for `needs`: whether it runs, and what is missing.
pub fn for_me(policy: &AppPolicy, person: &Person, needs: &AppNeeds) -> AppForMe {
    let grown = match grown(policy, needs) {
        Ok(grown) => grown,
        Err(_) => return AppForMe::Unavailable,
    };
    let policy = grown.as_ref().map_or(policy, |(grown, _)| grown);
    let rules = RulesFor::person(policy, &person.username, person.role.as_deref());
    AppForMe::Checked {
        app_id: needs.app_id.clone(),
        may_use: rules.may_use(needs),
        missing: rules.blocked(&needs.required),
        without: rules.blocked(&needs.optional),
    }
}

/// Of `entries` an install lists under `cap`, those `reach` leaves: all where no rules are set.
pub fn allowed_of(reach: Option<&AppReach>, cap: Capability, entries: Vec<String>) -> Vec<String> {
    match reach {
        Some(reach) => reach.listed(cap, &entries),
        None => entries,
    }
}

impl AppReach {
    pub fn of(rules: &RulesFor<'_>, needs: &AppNeeds) -> Self {
        let missing = rules.blocked(&needs.required);
        if let Some(first) = missing.iter().next() {
            return Self {
                allowed: BTreeSet::new(),
                stopped: Some(refusal_for(first)),
            };
        }
        let allowed = needs.all().filter(|grant| rules.allows(grant)).cloned();
        Self {
            allowed: allowed.collect(),
            stopped: None,
        }
    }

    /// What `policy` leaves `person` of an app asking for `needs`, its standing entries having
    /// taken in what the app asks for. An app they cannot take in runs for nobody.
    pub fn under(policy: &AppPolicy, person: &Person, needs: &AppNeeds) -> Self {
        let grown = match grown(policy, needs) {
            Ok(grown) => grown,
            Err(_) => return Self::nothing(),
        };
        let policy = grown.as_ref().map_or(policy, |(grown, _)| grown);
        let rules = RulesFor::person(policy, &person.username, person.role.as_deref());
        Self::of(&rules, needs)
    }

    /// What an install for `people` may be granted: anything, if the app runs for one of them.
    pub fn for_any(policy: &AppPolicy, people: &[Person], needs: &AppNeeds) -> Self {
        let mut stopped = Self::nothing();
        for person in people {
            let reach = Self::under(policy, person, needs);
            if reach.stopped.is_none() {
                return Self::everything(needs);
            }
            stopped = reach;
        }
        stopped
    }

    /// All `needs` asks for: whoever runs the app is decided person by person, at every call.
    fn everything(needs: &AppNeeds) -> Self {
        Self {
            allowed: needs.all().cloned().collect(),
            stopped: None,
        }
    }

    /// An app whose needs cannot be read runs for nobody.
    pub fn nothing() -> Self {
        Self {
            allowed: BTreeSet::new(),
            stopped: Some(AppsRefusal::Unavailable),
        }
    }

    pub fn runs(&self) -> Result<(), AppsRefusal> {
        self.stopped.clone().map_or(Ok(()), Err)
    }

    /// Whether anything of `cap` is allowed. Which parameters is `listed`.
    pub fn has(&self, cap: Capability) -> bool {
        self.allowed.iter().any(|g| g.capability() == Some(cap))
    }

    /// Of a manifest's `entries` under `cap`, those allowed whole: a host listed without a port
    /// is handed on only if every port it is reached on is allowed.
    pub fn listed(&self, cap: Capability, entries: &[String]) -> Vec<String> {
        let allowed = |entry: &&String| {
            grants_of_entry(cap, entry)
                .is_ok_and(|grants| grants.iter().all(|g| self.allowed.contains(g)))
        };
        entries.iter().filter(allowed).cloned().collect()
    }
}
