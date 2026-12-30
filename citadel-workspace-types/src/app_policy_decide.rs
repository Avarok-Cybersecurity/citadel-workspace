//! What a workspace's rules say about one person and one grant. Pure.
//!
//! The closest rule wins: a rule for one person beats a rule for their role, which beats a rule
//! for everyone. In a layer, a rule about one parameter beats a rule about its whole permission,
//! and where two entries of one layer disagree about the same grant, `Block` wins. A layer with a
//! default is final for whoever it covers.

use crate::app_grant::{AppGrant, GrantKind};
use crate::app_needs::AppNeeds;
use crate::app_policy::{AppPolicy, PolicyEffect, PolicyLayer, PolicyMode};
use crate::apps::GrantCategory;
use std::collections::{BTreeMap, BTreeSet};

/// What `mode` says about a grant no rule names. A grant this version does not know is blocked.
pub fn by_default(mode: PolicyMode, grant: &AppGrant) -> PolicyEffect {
    let allowed = match (mode, grant.kind()) {
        (PolicyMode::Everyday, Some(GrantKind::App(_))) => true,
        (PolicyMode::Locked, Some(GrantKind::App(_))) | (_, None) => false,
        (mode, Some(GrantKind::Permission(cap) | GrantKind::Parameter(cap, _))) => match mode {
            PolicyMode::Everyday => cap.everyday(),
            PolicyMode::Locked => cap.category() == GrantCategory::Basics,
        },
    };
    if allowed {
        PolicyEffect::Allow
    } else {
        PolicyEffect::Block
    }
}

struct LayerRules<'a> {
    default: Option<PolicyMode>,
    effects: BTreeMap<&'a AppGrant, PolicyEffect>,
}

impl<'a> LayerRules<'a> {
    fn of(layer: &'a PolicyLayer) -> Self {
        let mut effects = BTreeMap::new();
        for entry in &layer.entries {
            for grant in &entry.grants {
                let effect = effects.entry(grant).or_insert(entry.effect);
                if entry.effect == PolicyEffect::Block {
                    *effect = PolicyEffect::Block;
                }
            }
        }
        Self {
            default: layer.default,
            effects,
        }
    }
}

/// The rules as they bear on one person, closest layer first.
pub struct RulesFor<'a> {
    layers: Vec<LayerRules<'a>>,
}

impl<'a> RulesFor<'a> {
    /// `username`'s rules in `policy`, `role` being the id of the role they hold now.
    pub fn person(policy: &'a AppPolicy, username: &str, role: Option<&str>) -> Self {
        let layers = [
            policy.members.get(username),
            role.and_then(|id| policy.roles.get(id)),
            Some(&policy.everyone),
        ];
        Self {
            layers: layers.into_iter().flatten().map(LayerRules::of).collect(),
        }
    }

    pub fn decide(&self, grant: &AppGrant) -> PolicyEffect {
        let family = grant.family();
        for layer in &self.layers {
            let exact = layer.effects.get(grant);
            let ruled = exact.or_else(|| family.as_ref().and_then(|f| layer.effects.get(f)));
            if let Some(effect) = ruled {
                return *effect;
            }
            if let Some(mode) = layer.default {
                return by_default(mode, grant);
            }
        }
        PolicyEffect::Block
    }

    pub fn allows(&self, grant: &AppGrant) -> bool {
        self.decide(grant) == PolicyEffect::Allow
    }

    /// Whether an app that needs `needs` runs for them: everything it requires is allowed.
    pub fn may_use(&self, needs: &AppNeeds) -> bool {
        needs.required.iter().all(|grant| self.allows(grant))
    }

    /// Which of `grants` they are not allowed.
    pub fn blocked(&self, grants: &BTreeSet<AppGrant>) -> BTreeSet<AppGrant> {
        grants
            .iter()
            .filter(|grant| !self.allows(grant))
            .cloned()
            .collect()
    }
}
