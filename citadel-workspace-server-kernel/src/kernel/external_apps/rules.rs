//! pq-oauth's pure rules: the subset rule (contract formats §1), what the consent screen offers,
//! and what a registration may say. No I/O: the kernel gathers the facts and asks these.

use citadel_workspace_types::external_apps::{
    grant_requirements, ExternalAppRegistration, ExternalGrant,
};
use citadel_workspace_types::external_apps_protocol::{GrantOffer, GrantOfferState};
use citadel_workspace_types::structs::Permission;
use std::collections::{BTreeSet, HashSet};

/// What the subset rule needs to know about the member, read now, never cached.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MemberFacts {
    /// Still a member of the workspace and not banned.
    pub live: bool,
    /// The workspace-wide permissions among those any grant needs (`grant_requirements`).
    pub held: HashSet<Permission>,
    /// A valid portable-identity binding is stored (the `identity` grant).
    pub has_identity_binding: bool,
}

impl MemberFacts {
    /// No longer a member, or banned: holds nothing.
    pub fn gone() -> Self {
        Self {
            live: false,
            held: HashSet::new(),
            has_identity_binding: false,
        }
    }

    /// Every permission a grant can need, so the kernel reads exactly these.
    pub fn permissions_to_read() -> HashSet<Permission> {
        citadel_identity::oauth::ALL_GRANTS
            .into_iter()
            .flat_map(|grant| grant_requirements(grant.into()).iter().copied())
            .collect()
    }
}

/// Whether the member meets everything `grant` needs beyond the app's cap.
fn member_meets(grant: ExternalGrant, app: &ExternalAppRegistration, member: &MemberFacts) -> bool {
    let permissions = grant_requirements(grant)
        .iter()
        .all(|p| member.held.contains(p));
    let extra = match grant {
        ExternalGrant::Renew => app.draft.refresh_allowed,
        ExternalGrant::Identity => member.has_identity_binding,
        _ => true,
    };
    permissions && extra
}

/// The subset rule: nothing for a gone member, a missing or disabled app, or a member without
/// `UseExternalApps`; otherwise `consented ∩ max_grants ∩ what the member meets now`.
pub fn effective_grants(
    consented: &BTreeSet<ExternalGrant>,
    app: Option<&ExternalAppRegistration>,
    member: &MemberFacts,
) -> BTreeSet<ExternalGrant> {
    let Some(app) = app else {
        return BTreeSet::new();
    };
    if !member.live || !app.is_active() || !member.held.contains(&Permission::UseExternalApps) {
        return BTreeSet::new();
    }
    consented
        .iter()
        .copied()
        .filter(|grant| app.draft.max_grants.contains(grant) && member_meets(*grant, app, member))
        .collect()
}

/// What the consent screen shows for each requested grant. `NotAllowed` wins over `NotHeld`: the
/// app's cap is the admin's statement, whatever the member holds.
pub fn offers(
    requested: &BTreeSet<ExternalGrant>,
    app: &ExternalAppRegistration,
    member: &MemberFacts,
) -> Vec<GrantOffer> {
    requested
        .iter()
        .map(|grant| {
            let state = if !app.draft.max_grants.contains(grant) {
                GrantOfferState::NotAllowed
            } else if !member.live || !member_meets(*grant, app, member) {
                GrantOfferState::NotHeld
            } else {
                GrantOfferState::Available
            };
            GrantOffer {
                grant: *grant,
                state,
            }
        })
        .collect()
}

/// What consent grants: the switched-on choice, never wider than what was asked or is effective.
pub fn granted_at_consent(
    chosen: &BTreeSet<ExternalGrant>,
    requested: &BTreeSet<ExternalGrant>,
    app: &ExternalAppRegistration,
    member: &MemberFacts,
) -> BTreeSet<ExternalGrant> {
    let asked: BTreeSet<ExternalGrant> = chosen.intersection(requested).copied().collect();
    effective_grants(&asked, Some(app), member)
}
