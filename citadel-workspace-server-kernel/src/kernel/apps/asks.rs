//! Asks to install an app (`citadel_workspace_types::apps_social`): where a member may ask for it,
//! how often, who could answer, and what an answer does. Pure: the handler gathers the snapshots.
//!
//! Who could answer is exactly who could install it there as asked: the same `may_install_at`,
//! node authority and `check_grant` an install is decided by (install.rs), with every capability
//! the manifest asks for. It is decided again when someone answers, so a member who lost the
//! permission since cannot answer, and one who gained it can.

use super::facts::PermissionSnapshot;
use super::rules::{check_grant, may_install_at};
use citadel_workspace_types::apps::{Capability, InstallScope, ScopeKind};
use citadel_workspace_types::apps_install::{AppInstall, AppsRefusal};
use citadel_workspace_types::apps_manifest::CapabilityRequest;
use citadel_workspace_types::apps_social::{
    AskDecision, AskState, InstallAsk, ASK_AFTER_DECLINE_MS, ASK_INTERVAL_MS,
    MAX_OPEN_ASKS_PER_MEMBER,
};
use citadel_workspace_types::structs::Permission;
use std::collections::BTreeSet;

/// What deciding whether one member could install an asked app reads.
pub struct ApproverInput<'a> {
    pub member: &'a str,
    pub scope: &'a InstallScope,
    pub supported: &'a [ScopeKind],
    pub requests: &'a [CapabilityRequest],
    pub first_party_key: bool,
    /// The member's permissions on the workspace root, and on the scope's node.
    pub at_root: &'a PermissionSnapshot,
    pub at_authority: &'a PermissionSnapshot,
}

/// Every capability the manifest asks for: what an ask asks to be granted.
pub fn asked_capabilities(requests: &[CapabilityRequest]) -> BTreeSet<Capability> {
    requests.iter().map(|r| r.cap).collect()
}

/// Whether `input.member` could install the app at the scope with everything it asks for.
pub fn may_approve(input: &ApproverInput<'_>) -> bool {
    let root = |p: Permission| input.at_root.holds(p);
    if may_install_at(input.scope, input.supported, input.member, &root).is_err() {
        return false;
    }
    let for_others = input.scope != &InstallScope::SelfOnly(input.member.to_string());
    if for_others && !input.at_authority.holds(Permission::UpdateNodeSettings) {
        return false;
    }
    let authority = |p: Permission| input.at_authority.holds(p);
    let all = asked_capabilities(input.requests);
    check_grant(input.requests, &all, &authority, input.first_party_key).is_ok()
}

/// `may_approve` in a workspace with rules about apps: whoever could install it there, the rules
/// saying at the install what it may do, and whoever may change the asker's rules.
pub fn may_approve_ruled(input: &ApproverInput<'_>, edits_the_asker: bool) -> bool {
    let root = |p: Permission| input.at_root.holds(p);
    let places = may_install_at(input.scope, input.supported, input.member, &root).is_ok()
        && input.at_authority.holds(Permission::UpdateNodeSettings);
    places || edits_the_asker
}

/// Whether `asker` may ask for an install at `scope`: for themselves, a chat they are in, a node
/// (the handler checks they view it) or the workspace. Chosen people are not asked for.
pub fn may_ask_for(scope: &InstallScope, asker: &str) -> Result<(), AppsRefusal> {
    let ok = match scope {
        InstallScope::SelfOnly(user) => user == asker,
        InstallScope::GroupChat { .. } | InstallScope::PeerChat { .. } => {
            scope.named_members().iter().any(|m| m == asker)
        }
        InstallScope::Workspace | InstallScope::Node(_) | InstallScope::NodeTree(_) => true,
        InstallScope::Users(_) => false,
    };
    if ok && scope.scope_key().is_some() {
        Ok(())
    } else {
        Err(AppsRefusal::ScopeNotSupported)
    }
}

fn same_place(a: &InstallScope, b: &InstallScope) -> bool {
    a.scope_key().is_some() && a.scope_key() == b.scope_key()
}

/// Why `asker` may not ask for `app_id` at `scope` at `now`, given every stored ask; None when
/// they may. An open ask for the same app and place is refused rather than repeated.
pub fn ask_limit(
    asks: &[InstallAsk],
    asker: &str,
    app_id: &str,
    scope: &InstallScope,
    now: u64,
) -> Option<AppsRefusal> {
    let theirs: Vec<&InstallAsk> = asks.iter().filter(|a| a.asked_by == asker).collect();
    let limit = |why: &str| Some(AppsRefusal::Limit(why.to_string()));
    let same = |a: &&&InstallAsk| a.app_id == app_id && same_place(&a.scope, scope);
    if theirs
        .iter()
        .filter(same)
        .any(|a| a.state == AskState::Open)
    {
        return limit("already asked");
    }
    let declined_lately = theirs.iter().filter(same).any(|a| {
        matches!(a.state, AskState::Declined { at_ms, .. } if now.saturating_sub(at_ms) < ASK_AFTER_DECLINE_MS)
    });
    if declined_lately {
        return limit("declined lately");
    }
    if theirs
        .iter()
        .any(|a| now.saturating_sub(a.asked_at_ms) < ASK_INTERVAL_MS)
    {
        return limit("asked a moment ago");
    }
    let open = theirs.iter().filter(|a| a.state == AskState::Open).count();
    if open >= MAX_OPEN_ASKS_PER_MEMBER {
        return limit("too many open asks");
    }
    None
}

/// `ask` answered by `by` at `now`. Approving names the install made for it, which must be the
/// asked app at the asked place. An answered ask is refused with how it was answered.
pub fn answered(
    ask: &InstallAsk,
    decision: &AskDecision,
    by: &str,
    now: u64,
    install: Option<&AppInstall>,
) -> Result<InstallAsk, AppsRefusal> {
    if ask.state != AskState::Open {
        return Err(AppsRefusal::AlreadyAnswered(ask.state.clone()));
    }
    let state = match decision {
        AskDecision::Decline => AskState::Declined {
            by: by.to_string(),
            at_ms: now,
        },
        AskDecision::Approve { install_id } => {
            let fits = install.is_some_and(|i| {
                &i.id == install_id && i.app_id == ask.app_id && same_place(&i.scope, &ask.scope)
            });
            if !fits {
                return Err(AppsRefusal::Unavailable);
            }
            AskState::Approved {
                by: by.to_string(),
                at_ms: now,
                install_id: install_id.clone(),
            }
        }
    };
    Ok(InstallAsk {
        state,
        ..ask.clone()
    })
}
