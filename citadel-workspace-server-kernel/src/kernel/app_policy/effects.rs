//! What a change to the rules does to the apps people use, for the person about to save it.
//! Counted over the rules themselves, by the same `RulesFor` the server decides with. What a
//! member's own role lets them do on a page is not counted: the rules do not change it.

use citadel_workspace_types::app_grant::{AppGrant, GrantKind};
use citadel_workspace_types::app_needs::AppNeeds;
use citadel_workspace_types::app_policy::AppPolicy;
use citadel_workspace_types::app_policy_answers::{AppEffect, AppEffectKind, KnownApp};
use citadel_workspace_types::app_policy_decide::RulesFor;
use citadel_workspace_types::apps::Capability;
use std::collections::{BTreeMap, BTreeSet};

/// One install of an app, as the rules see it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SeenInstall {
    /// What the release it runs asks for.
    pub needs: AppNeeds,
    /// What it was granted, of what the app asks for.
    pub granted: BTreeSet<AppGrant>,
    /// Of that, what its installer may still grant: what it uses where no rules are set.
    pub installer_may: BTreeSet<AppGrant>,
    pub reaches: BTreeSet<String>,
}

impl SeenInstall {
    /// Whether it runs where no rules are set: its installer may grant all it requires.
    pub fn runs_unruled(&self) -> bool {
        self.needs.required.is_subset(&self.installer_may)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SeenApp {
    /// Its `needs` are what any release the server knows asks for.
    pub app: KnownApp,
    pub installs: Vec<SeenInstall>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Person {
    pub username: String,
    /// The id of the role they hold.
    pub role: Option<String>,
}

/// Of what `needs` asks for, what `granted` capabilities cover; the identity always.
pub fn covered(needs: &AppNeeds, granted: &dyn Fn(Capability) -> bool) -> BTreeSet<AppGrant> {
    let within = |grant: &&AppGrant| match grant.kind() {
        Some(GrantKind::App(_)) => true,
        _ => grant
            .capability()
            .is_some_and(|cap| cap.is_intrinsic() || granted(cap)),
    };
    needs.all().filter(within).cloned().collect()
}

/// What `seen` may do for `person`: None when it does not run for them. `rules` None: not set up.
fn held(
    seen: &SeenApp,
    person: &Person,
    rules: Option<&RulesFor<'_>>,
) -> Option<BTreeSet<AppGrant>> {
    let needs = &seen.app.needs;
    let runs = |install: &SeenInstall| match rules {
        None => install.runs_unruled(),
        Some(rules) => rules.may_use(&install.needs),
    };
    if seen.installs.is_empty() {
        let may = rules.is_some_and(|rules| rules.may_use(needs));
        return may.then(|| needs.required.clone());
    }
    let mut held: Option<BTreeSet<AppGrant>> = None;
    for install in &seen.installs {
        if !install.reaches.contains(&person.username) || !runs(install) {
            continue;
        }
        let now = match rules {
            None => install.installer_may.clone(),
            Some(rules) => {
                let allowed = install.granted.iter().filter(|g| rules.allows(g));
                allowed.cloned().collect()
            }
        };
        held.get_or_insert_with(BTreeSet::new).extend(now);
    }
    held
}

/// What an app must be allowed to run here: what its installs ask, or it, if it has none.
fn required_of(seen: &SeenApp) -> BTreeSet<AppGrant> {
    if seen.installs.is_empty() {
        return seen.app.needs.required.clone();
    }
    let installs = seen.installs.iter();
    installs.flat_map(|i| i.needs.required.clone()).collect()
}

/// How `before` became `after`, with the grants that made the difference.
fn differences(
    seen: &SeenApp,
    before: Option<BTreeSet<AppGrant>>,
    after: Option<BTreeSet<AppGrant>>,
    (was, is): (Option<&RulesFor<'_>>, &RulesFor<'_>),
) -> Vec<(AppEffectKind, BTreeSet<AppGrant>)> {
    match (before, after) {
        (None, None) => Vec::new(),
        (Some(_), None) => vec![(AppEffectKind::Stops, is.blocked(&required_of(seen)))],
        (None, Some(_)) => {
            let opened = was.map_or_else(BTreeSet::new, |rules| rules.blocked(&required_of(seen)));
            vec![(AppEffectKind::Starts, opened)]
        }
        (Some(before), Some(after)) => {
            let lost: BTreeSet<AppGrant> = before.difference(&after).cloned().collect();
            let gained: BTreeSet<AppGrant> = after.difference(&before).cloned().collect();
            let both = [(AppEffectKind::Less, lost), (AppEffectKind::More, gained)];
            both.into_iter().filter(|(_, g)| !g.is_empty()).collect()
        }
    }
}

/// People the rules cannot tell apart: those with no rules of their own, by role.
fn group_of(
    person: &Person,
    policies: [Option<&AppPolicy>; 2],
) -> (Option<String>, Option<String>) {
    let mut policies = policies.into_iter().flatten();
    let own = policies.any(|p| p.members.contains_key(&person.username));
    (own.then(|| person.username.clone()), person.role.clone())
}

#[derive(Default)]
struct Tally {
    grants: BTreeSet<AppGrant>,
    people: u32,
    includes_me: bool,
}

/// What changes when `after` replaces `before` (None: not set up), for each of `people`. An app
/// nobody installed is counted by who could, once there are rules to say so.
pub fn effects(
    before: Option<&AppPolicy>,
    after: &AppPolicy,
    apps: &[SeenApp],
    people: &[Person],
    me: &str,
) -> Vec<AppEffect> {
    let mut rules = BTreeMap::new();
    for person in people {
        rules
            .entry(group_of(person, [before, Some(after)]))
            .or_insert_with(|| {
                let of = |p| RulesFor::person(p, &person.username, person.role.as_deref());
                (before.map(of), of(after))
            });
    }
    let mut tallies: BTreeMap<(AppEffectKind, usize), Tally> = BTreeMap::new();
    for (at, seen) in apps.iter().enumerate() {
        if seen.installs.is_empty() && before.is_none() {
            continue;
        }
        for person in people {
            let Some((was, is)) = rules.get(&group_of(person, [before, Some(after)])) else {
                continue;
            };
            let (had, has) = (
                held(seen, person, was.as_ref()),
                held(seen, person, Some(is)),
            );
            for (kind, grants) in differences(seen, had, has, (was.as_ref(), is)) {
                let tally = tallies.entry((kind, at)).or_default();
                tally.grants.extend(grants);
                tally.people += 1;
                tally.includes_me |= person.username == me;
            }
        }
    }
    let told = tallies.into_iter().map(|((kind, at), tally)| AppEffect {
        app_id: apps[at].app.needs.app_id.clone(),
        name: apps[at].app.name.clone(),
        installed: apps[at].app.installed,
        kind,
        grants: tally.grants,
        people: tally.people,
        includes_me: tally.includes_me,
    });
    told.collect()
}
