//! The rules a workspace starts with: the chosen default, entries for Citadel's own apps, and,
//! when asked, what the apps that run today use. Every one is an ordinary entry, listed and
//! removable.
//!
//! Two things are never written here, whatever the choice, and stay off until someone allows them
//! by name: device-to-device serving, which lets other devices run requests on this one, unseen by
//! the server, and the public web, which is every site there is. An app that cannot run without it gets no entry, so the list never says an app is
//! allowed that does not run.

use super::edit::{difference, within_layer_bound, within_policy_bounds, Edited};
use super::resolve::{allowed_by_name_only, is_basic, resolve, Maker};
use citadel_app_sdk_types::GRANT_TABLE_VERSION;
use citadel_workspace_types::app_grant::{AppGrant, GrantKind};
use citadel_workspace_types::app_needs::AppNeeds;
use citadel_workspace_types::app_policy::{
    AppPolicy, PolicyEffect, PolicyEntry, PolicyLayer, PolicyMode, PolicySelector, PolicySetup,
    PolicySubject,
};
use citadel_workspace_types::app_policy_answers::PolicyRefusal;
use citadel_workspace_types::app_policy_decide::by_default;
use citadel_workspace_types::app_policy_protocol::SetupDraft;
use citadel_workspace_types::apps::Capability;
use std::collections::{BTreeMap, BTreeSet};

/// What an app that runs today uses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InUse {
    pub needs: AppNeeds,
    /// Of what it asks for, what its installs were granted and may do now.
    pub used: BTreeSet<AppGrant>,
}

pub struct SetupFacts<'a> {
    /// Citadel's own apps, as this workspace recorded them.
    pub first_party: &'a [AppNeeds],
    pub in_use: &'a [InUse],
    /// Every app the server knows.
    pub apps: &'a [AppNeeds],
}

fn never_set_up(grant: &AppGrant) -> bool {
    grant.capability() == Some(Capability::IhttpP2pServe) || allowed_by_name_only(grant)
}

fn needs_what_is_never_set_up(needs: &AppNeeds) -> bool {
    needs.required.iter().any(never_set_up)
}

/// What one of Citadel's own apps gets under `mode`. Locked: the app, and what it asks for.
/// Everyday: only the exact servers and hosts it names, which are otherwise off.
fn first_party_grants(mode: PolicyMode, needs: &AppNeeds) -> BTreeSet<AppGrant> {
    needs
        .all()
        .filter(|grant| !is_basic(grant) && !never_set_up(grant))
        .filter(|grant| match mode {
            PolicyMode::Locked => true,
            PolicyMode::Everyday => {
                matches!(grant.kind(), Some(GrantKind::Parameter(..)))
                    && by_default(mode, grant) == PolicyEffect::Block
            }
        })
        .cloned()
        .collect()
}

/// The rules `draft` sets up, and the entries they start with.
pub fn set_up(
    draft: &SetupDraft,
    request_id: &str,
    facts: &SetupFacts<'_>,
    maker: &Maker<'_>,
) -> Result<Edited, PolicyRefusal> {
    let mode = draft.choice.default_mode();
    let mut everyone = PolicyLayer {
        default: Some(mode),
        entries: Vec::new(),
    };
    let left_out = |needs: &AppNeeds| draft.leave_out.contains(&needs.app_id);
    let mut allowed: BTreeSet<AppGrant> = BTreeSet::new();
    let mut allow = |app_id: &str, grants: BTreeSet<AppGrant>| {
        let new: BTreeSet<AppGrant> = grants.difference(&allowed).cloned().collect();
        if new.is_empty() {
            return;
        }
        allowed.extend(new.iter().cloned());
        everyone.entries.push(PolicyEntry {
            id: maker.id_of(everyone.entries.len()),
            selector: PolicySelector::App(app_id.to_string()),
            effect: PolicyEffect::Allow,
            grants: new,
            like: None,
            standing: false,
            by: maker.by.to_string(),
            at_ms: maker.at_ms,
        });
    };
    let runs = |needs: &&AppNeeds| !needs_what_is_never_set_up(needs) && !left_out(needs);
    for needs in facts.first_party.iter().filter(runs) {
        allow(&needs.app_id, first_party_grants(mode, needs));
    }
    let kept = facts.in_use.iter().filter(|_| draft.keep_installed);
    for in_use in kept.filter(|app| runs(&&app.needs)) {
        let identity = AppGrant::app(&in_use.needs.app_id).ok();
        let used = in_use.used.iter().cloned().chain(identity);
        let used = used.filter(|g| !never_set_up(g) && by_default(mode, g) == PolicyEffect::Block);
        allow(&in_use.needs.app_id, used.collect());
    }
    for draft in &draft.add {
        let entry = resolve(draft, facts.apps, maker, everyone.entries.len())?;
        everyone.entries.push(entry);
        within_layer_bound(&everyone)?;
    }
    within_layer_bound(&everyone)?;
    let changes = vec![difference(
        &PolicySubject::Everyone,
        &PolicyLayer::default(),
        &everyone,
    )];
    let policy = AppPolicy {
        revision: maker.revision,
        table_version: GRANT_TABLE_VERSION,
        setup: PolicySetup {
            by: maker.by.to_string(),
            at_ms: maker.at_ms,
            choice: draft.choice,
            request_id: request_id.to_string(),
        },
        everyone,
        roles: BTreeMap::new(),
        members: BTreeMap::new(),
    };
    within_policy_bounds(&policy)?;
    Ok(Edited { policy, changes })
}
