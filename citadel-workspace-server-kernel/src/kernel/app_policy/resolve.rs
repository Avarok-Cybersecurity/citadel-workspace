//! The grants a rule writes, worked out when it is saved, and what a standing one takes in later.

use citadel_app_sdk_types::GrantCategory;
use citadel_workspace_types::app_grant::{takes_parameter, AppGrant, GrantKind};
use citadel_workspace_types::app_needs::AppNeeds;
use citadel_workspace_types::app_pattern::GrantPattern;
use citadel_workspace_types::app_policy::{AppPolicy, PolicyEffect, PolicyEntry, PolicySelector};
use citadel_workspace_types::app_policy_answers::{PolicyRefusal, SubjectChange};
use citadel_workspace_types::app_policy_protocol::{DraftSelector, EntryDraft, MAX_ENTRY_GRANTS};
use citadel_workspace_types::apps::Capability;
use std::collections::BTreeSet;

/// Who is making the entry, and when.
pub struct Maker<'a> {
    pub by: &'a str,
    pub at_ms: u64,
    pub revision: u32,
}

impl Maker<'_> {
    /// The id of the `index`th entry this change makes: a revision is made once.
    pub fn id_of(&self, index: usize) -> String {
        format!("{}.{index}", self.revision)
    }
}

pub fn is_basic(grant: &AppGrant) -> bool {
    grant.category() == Some(GrantCategory::Basics)
}

/// Whether `grant` stays off, where a workspace allows by default, until someone decides.
fn off_until_allowed(grant: &AppGrant) -> bool {
    grant.capability().is_some_and(|cap| !cap.everyday())
}

fn needs_of<'a>(apps: &'a [AppNeeds], app_id: &str) -> Option<&'a AppNeeds> {
    apps.iter().find(|needs| needs.app_id == app_id)
}

/// Whether an app needing `needs` asks nothing beyond `grants`, its identity, its own copies and
/// the basics aside.
fn needs_no_more_than(needs: &AppNeeds, grants: &BTreeSet<AppGrant>) -> bool {
    let own = |grant: &AppGrant| match grant.kind() {
        Some(GrantKind::App(_)) => true,
        Some(GrantKind::Parameter(Capability::IhttpCall, id)) => id == needs.app_id,
        _ => false,
    };
    needs.required.iter().all(|grant| {
        own(grant)
            || is_basic(grant)
            || grants.contains(grant)
            || grant
                .family()
                .is_some_and(|family| grants.contains(&family))
    })
}

fn blocked_by_app(needs: Option<&AppNeeds>, like: &BTreeSet<GrantCategory>) -> BTreeSet<AppGrant> {
    needs
        .into_iter()
        .flat_map(AppNeeds::all)
        .filter(|grant| {
            let chosen = grant.category().is_some_and(|c| like.contains(&c));
            !is_basic(grant) && (off_until_allowed(grant) || chosen)
        })
        .cloned()
        .collect()
}

fn app_grants(
    app_id: &str,
    effect: PolicyEffect,
    like: Option<&BTreeSet<GrantCategory>>,
    apps: &[AppNeeds],
) -> Result<BTreeSet<AppGrant>, PolicyRefusal> {
    let unknown = || PolicyRefusal::UnknownApp(app_id.to_string());
    let identity = AppGrant::app(app_id).map_err(|_| unknown())?;
    let needs = needs_of(apps, app_id);
    // Banning an app takes its name alone; anything about what it asks for takes knowing that.
    if needs.is_none() && (effect == PolicyEffect::Allow || like.is_some()) {
        return Err(unknown());
    }
    let mut grants = match (effect, like) {
        (PolicyEffect::Block, None) => BTreeSet::new(),
        (PolicyEffect::Block, Some(like)) if like.contains(&GrantCategory::Basics) => {
            return Err(PolicyRefusal::BasicsOneByOne)
        }
        (PolicyEffect::Block, Some(like)) => blocked_by_app(needs, like),
        (PolicyEffect::Allow, Some(like)) if !like.is_empty() => {
            return Err(PolicyRefusal::Limit("like".to_string()))
        }
        (PolicyEffect::Allow, _) => needs
            .into_iter()
            .flat_map(AppNeeds::all)
            .filter(|grant| !is_basic(grant))
            .cloned()
            .collect(),
    };
    grants.insert(identity);
    if effect == PolicyEffect::Allow && like.is_some() {
        let alike = apps.iter().filter(|n| needs_no_more_than(n, &grants));
        let alike: Vec<AppGrant> = alike
            .filter_map(|n| AppGrant::app(&n.app_id).ok())
            .collect();
        grants.extend(alike);
    }
    Ok(grants)
}

/// What a pattern may write. An allowing one never writes a whole family, which would let in
/// every host that is ever named.
fn pattern_may_write(effect: PolicyEffect, grant: &AppGrant) -> bool {
    match grant.kind() {
        Some(GrantKind::Permission(cap)) => effect == PolicyEffect::Block || !takes_parameter(cap),
        Some(_) => true,
        None => false,
    }
}

fn pattern_grants(
    pattern: &GrantPattern,
    effect: PolicyEffect,
    apps: &[AppNeeds],
) -> BTreeSet<AppGrant> {
    let permissions = Capability::ALL.iter().map(|cap| AppGrant::permission(*cap));
    permissions
        .chain(apps.iter().flat_map(AppNeeds::all).cloned())
        .filter(|grant| pattern_may_write(effect, grant) && pattern.matches(grant))
        .collect()
}

/// `draft` as the entry it makes, `apps` being the apps the server knows now.
pub fn resolve(
    draft: &EntryDraft,
    apps: &[AppNeeds],
    maker: &Maker<'_>,
    index: usize,
) -> Result<PolicyEntry, PolicyRefusal> {
    let effect = draft.effect;
    let mut like_kept = None;
    let mut stands = false;
    let (selector, grants) = match &draft.selector {
        DraftSelector::App { app_id, like, .. } => {
            like_kept.clone_from(like);
            stands = effect == PolicyEffect::Allow && like.is_some();
            let grants = app_grants(app_id, effect, like.as_ref(), apps)?;
            (PolicySelector::App(app_id.clone()), grants)
        }
        DraftSelector::Pattern { text, standing } => {
            let pattern =
                GrantPattern::compile(text).map_err(|_| PolicyRefusal::BadPattern(text.clone()))?;
            stands = *standing;
            let grants = pattern_grants(&pattern, effect, apps);
            (PolicySelector::Pattern(text.clone()), grants)
        }
        DraftSelector::Category(GrantCategory::Basics) => {
            return Err(PolicyRefusal::BasicsOneByOne)
        }
        DraftSelector::Category(category) => {
            let within = Capability::ALL.iter().filter(|c| c.category() == *category);
            let grants = within.map(|cap| AppGrant::permission(*cap)).collect();
            (PolicySelector::Category(*category), grants)
        }
        DraftSelector::Grants(grants) => {
            if let Some(unknown) = grants.iter().find(|grant| grant.kind().is_none()) {
                return Err(PolicyRefusal::UnknownGrant(unknown.clone()));
            }
            (PolicySelector::Grants, grants.clone())
        }
    };
    if grants.is_empty() && !stands {
        return Err(PolicyRefusal::MatchesNothing);
    }
    within_bound(&grants)?;
    Ok(PolicyEntry {
        id: maker.id_of(index),
        selector,
        effect,
        grants,
        like: like_kept,
        standing: stands,
        by: maker.by.to_string(),
        at_ms: maker.at_ms,
    })
}

fn within_bound(grants: &BTreeSet<AppGrant>) -> Result<(), PolicyRefusal> {
    if grants.len() > MAX_ENTRY_GRANTS {
        return Err(PolicyRefusal::Limit("entry_grants".to_string()));
    }
    Ok(())
}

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
