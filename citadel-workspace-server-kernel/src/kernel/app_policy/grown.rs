//! What a workspace's standing rules take in of an app the server meets after they were made.

use super::resolve::{needs_no_more_than, pattern_grants, within_bound};
use citadel_workspace_types::app_grant::AppGrant;
use citadel_workspace_types::app_needs::AppNeeds;
use citadel_workspace_types::app_pattern::GrantPattern;
use citadel_workspace_types::app_policy::{AppPolicy, PolicyEntry, PolicySelector};
use citadel_workspace_types::app_policy_answers::{PolicyRefusal, SubjectChange};
use std::collections::BTreeSet;

/// What `entry` takes in of an app the server meets, if it is a standing one.
fn taken_in(entry: &PolicyEntry, met: &AppNeeds) -> BTreeSet<AppGrant> {
    if !entry.standing {
        return BTreeSet::new();
    }
    match &entry.selector {
        PolicySelector::Pattern(text) => match GrantPattern::compile(text) {
            Ok(pattern) => pattern_grants(&pattern, entry.effect, std::slice::from_ref(met)),
            Err(_) => BTreeSet::new(),
        },
        PolicySelector::App(_) if needs_no_more_than(met, &entry.grants) => {
            AppGrant::app(&met.app_id).into_iter().collect()
        }
        PolicySelector::App(_) | PolicySelector::Category(_) | PolicySelector::Grants => {
            BTreeSet::new()
        }
    }
}

/// The rules once the standing entries have taken in what `met` asks for, and what that changed;
/// None when it changes nothing.
pub fn grown(
    policy: &AppPolicy,
    met: &AppNeeds,
) -> Result<Option<(AppPolicy, Vec<SubjectChange>)>, PolicyRefusal> {
    let mut next = policy.clone();
    let mut changes = Vec::new();
    for subject in policy.subjects() {
        let Some(mut layer) = policy.layer(&subject).cloned() else {
            continue;
        };
        let mut change = SubjectChange {
            subject: subject.clone(),
            added: Vec::new(),
            removed: Vec::new(),
            default_before: layer.default,
            default_after: layer.default,
        };
        for entry in &mut layer.entries {
            let mut grants = entry.grants.clone();
            grants.extend(taken_in(entry, met));
            if grants.len() > entry.grants.len() {
                within_bound(&grants)?;
                change.removed.push(entry.clone());
                entry.grants = grants;
                change.added.push(entry.clone());
            }
        }
        if !change.added.is_empty() {
            next.set_layer(&subject, layer);
            changes.push(change);
        }
    }
    if changes.is_empty() {
        return Ok(None);
    }
    next.revision += 1;
    Ok(Some((next, changes)))
}
