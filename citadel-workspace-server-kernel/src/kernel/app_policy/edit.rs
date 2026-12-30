//! A change to the rules, applied, with what it changed. The handler has checked the revision and
//! saves the result; a result is never saved in part.

use super::authority::Editor;
use super::resolve::{resolve, Maker};
use citadel_app_sdk_types::GRANT_TABLE_VERSION;
use citadel_workspace_types::app_needs::AppNeeds;
use citadel_workspace_types::app_policy::{AppPolicy, PolicyEntry, PolicyLayer, PolicySubject};
use citadel_workspace_types::app_policy_answers::{PolicyRefusal, SubjectChange};
use citadel_workspace_types::app_policy_protocol::{
    DefaultChange, PolicyChange, MAX_LAYER_ENTRIES, MAX_POLICY_BYTES, MAX_STANDING_ENTRIES,
};
use std::collections::BTreeSet;

/// The rules a change makes, and what it changed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Edited {
    pub policy: AppPolicy,
    pub changes: Vec<SubjectChange>,
}

/// What changed for `subject` between two layers.
pub fn difference(
    subject: &PolicySubject,
    before: &PolicyLayer,
    after: &PolicyLayer,
) -> SubjectChange {
    let missing_from = |layer: &PolicyLayer, entries: &[PolicyEntry]| -> Vec<PolicyEntry> {
        let gone = entries.iter().filter(|e| !layer.entries.contains(e));
        gone.cloned().collect()
    };
    SubjectChange {
        subject: subject.clone(),
        added: missing_from(before, &after.entries),
        removed: missing_from(after, &before.entries),
        default_before: before.default,
        default_after: after.default,
    }
}

pub fn within_layer_bound(layer: &PolicyLayer) -> Result<(), PolicyRefusal> {
    if layer.entries.len() > MAX_LAYER_ENTRIES {
        return Err(PolicyRefusal::Limit("layer_entries".to_string()));
    }
    Ok(())
}

/// The bounds on the rules as a whole.
pub fn within_policy_bounds(policy: &AppPolicy) -> Result<(), PolicyRefusal> {
    let limit = |what: &str| Err(PolicyRefusal::Limit(what.to_string()));
    let subjects = policy.subjects();
    let layers = subjects.iter().filter_map(|subject| policy.layer(subject));
    let entries = layers.flat_map(|layer| &layer.entries);
    if entries.filter(|entry| entry.standing).count() > MAX_STANDING_ENTRIES {
        return limit("standing_entries");
    }
    let bytes = serde_json::to_vec(policy).map_or(usize::MAX, |bytes| bytes.len());
    if bytes > MAX_POLICY_BYTES {
        return limit("policy_bytes");
    }
    Ok(())
}

/// `change` made to `policy` by `editor`, `apps` being the apps the server knows.
pub fn apply(
    policy: &AppPolicy,
    change: &PolicyChange,
    editor: &Editor<'_>,
    apps: &[AppNeeds],
    maker: &Maker<'_>,
) -> Result<Edited, PolicyRefusal> {
    let subject = &change.subject;
    editor.may_edit(subject)?;
    let before = policy.layer(subject).cloned().unwrap_or_default();
    let mut layer = before.clone();
    for id in &change.remove {
        let at = layer.entries.iter().position(|entry| entry.id == *id);
        let at = at.ok_or_else(|| PolicyRefusal::NoSuchEntry(id.clone()))?;
        layer.entries.remove(at);
    }
    for (index, draft) in change.add.iter().enumerate() {
        layer.entries.push(resolve(draft, apps, maker, index)?);
        within_layer_bound(&layer)?;
    }
    match change.default {
        None => {}
        Some(DefaultChange::To(mode)) => layer.default = Some(mode),
        Some(DefaultChange::Inherit) if *subject == PolicySubject::Everyone => {
            return Err(PolicyRefusal::EveryoneNeedsADefault)
        }
        Some(DefaultChange::Inherit) => layer.default = None,
    }
    let changes = vec![difference(subject, &before, &layer)];
    let mut next = policy.clone();
    next.set_layer(subject, layer);
    next.revision = maker.revision;
    next.table_version = GRANT_TABLE_VERSION;
    within_policy_bounds(&next)?;
    Ok(Edited {
        policy: next,
        changes,
    })
}

/// `policy` without the rules of `people`; None when they have none.
pub fn without(policy: &AppPolicy, people: &BTreeSet<String>) -> Option<Edited> {
    let mut next = policy.clone();
    let mut changes = Vec::new();
    for username in people {
        if let Some(layer) = next.members.remove(username) {
            let subject = PolicySubject::Member(username.clone());
            changes.push(difference(&subject, &layer, &PolicyLayer::default()));
        }
    }
    next.revision += 1;
    let dropped = !changes.is_empty();
    dropped.then_some(Edited {
        policy: next,
        changes,
    })
}

/// The rules of `earlier` put back over `policy` by `editor`, who must be able to edit every
/// subject that changes. Rules for a role or person who is gone since are not put back.
pub fn restore(
    policy: &AppPolicy,
    earlier: &AppPolicy,
    editor: &Editor<'_>,
    maker: &Maker<'_>,
) -> Result<Edited, PolicyRefusal> {
    let mut subjects = policy.subjects();
    let returning = earlier.subjects();
    subjects.extend(returning.into_iter().filter(|s| policy.layer(s).is_none()));
    let mut next = policy.clone();
    let mut changes = Vec::new();
    for subject in &subjects {
        let before = policy.layer(subject).cloned().unwrap_or_default();
        let after = if editor.exists(subject) {
            earlier.layer(subject).cloned().unwrap_or_default()
        } else {
            PolicyLayer::default()
        };
        if before == after {
            continue;
        }
        if editor.exists(subject) {
            editor.may_edit(subject)?;
        }
        changes.push(difference(subject, &before, &after));
        next.set_layer(subject, after);
    }
    next.revision = maker.revision;
    next.table_version = GRANT_TABLE_VERSION;
    within_policy_bounds(&next)?;
    Ok(Edited {
        policy: next,
        changes,
    })
}
