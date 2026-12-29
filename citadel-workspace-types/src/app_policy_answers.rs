//! The answers to `app_policy_protocol`'s requests, carried by `AppsResponse::AppPolicy`.

use crate::app_grant::AppGrant;
use crate::app_needs::AppNeeds;
use crate::app_policy::{AppPolicy, PolicyEntry, PolicyMode, PolicySetup, PolicySubject};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AppPolicyResponse {
    /// `policy` absent: not set up, and members' roles decide.
    Policy {
        policy: Option<AppPolicy>,
        apps: Vec<KnownApp>,
    },
    /// One answer for each app asked about, in order. `revision` 0 and no answers: not set up.
    ForMe {
        revision: u32,
        answers: Vec<AppForMe>,
    },
    /// The rules as they would be, and what changes for whom.
    Preview {
        policy: AppPolicy,
        effects: Vec<AppEffect>,
    },
    Saved {
        policy: AppPolicy,
    },
    /// The rules are at this revision now: read them again. 0: not set up yet.
    Stale {
        revision: u32,
    },
    AlreadySetUp {
        setup: PolicySetup,
        revision: u32,
    },
    Changes {
        changes: Vec<PolicyRecord>,
    },
    Refused(PolicyRefusal),
    /// Pushed to every session when the rules changed.
    Changed {
        revision: u32,
    },
}

/// An app the server knows, from an install, a listing or Citadel's own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct KnownApp {
    pub name: String,
    pub installed: bool,
    /// One of Citadel's own.
    pub first_party: bool,
    pub needs: AppNeeds,
}

/// Whether the caller may use one app. Only their own answer, and never whose rule it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AppForMe {
    /// No such app, or one the caller may not see.
    Unavailable,
    Checked {
        app_id: String,
        /// Nothing it requires is blocked.
        may_use: bool,
        /// What it requires and the caller is not allowed.
        missing: BTreeSet<AppGrant>,
        /// What it would do without.
        without: BTreeSet<AppGrant>,
    },
}

/// What a change does to one app that is installed, or that someone could install.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AppEffect {
    pub app_id: String,
    pub name: String,
    pub installed: bool,
    pub kind: AppEffectKind,
    /// The permissions that made the difference.
    pub grants: BTreeSet<AppGrant>,
    /// How many people it is so for, and whether the viewer is one.
    pub people: u32,
    pub includes_me: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AppEffectKind {
    Stops,
    Starts,
    /// Runs on, with less.
    Less,
    /// Runs on, with more.
    More,
}

/// One saved change, as the history keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PolicyRecord {
    pub revision: u32,
    /// Empty when nobody of this workspace made the change.
    pub by: String,
    #[ts(type = "bigint")]
    pub at_ms: u64,
    pub request_id: String,
    pub cause: ChangeCause,
    pub changes: Vec<SubjectChange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum ChangeCause {
    Setup,
    Edit,
    Restored {
        to_revision: u32,
    },
    /// A standing entry took in grants of this app when the server first met them.
    Grew {
        app_id: String,
    },
    /// The accounts these rules were about are no longer registered.
    AccountGone,
    /// The people these rules were about became Owners, whose rules nobody may edit.
    BecameOwner,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SubjectChange {
    pub subject: PolicySubject,
    pub added: Vec<PolicyEntry>,
    pub removed: Vec<PolicyEntry>,
    pub default_before: Option<PolicyMode>,
    pub default_after: Option<PolicyMode>,
}

/// Why the rules were not read or changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PolicyRefusal {
    /// The caller does not hold `ManageRoles`.
    NotAnEditor,
    /// These rules are the caller's own, or for a role or person not below them.
    NotBelowYou(PolicySubject),
    /// No such role or member.
    NoSuchSubject(PolicySubject),
    /// No such entry in the subject's rules.
    NoSuchEntry(String),
    /// The history no longer holds, or never held, this revision.
    NoSuchRevision(u32),
    /// The server does not know what this app asks for: send its listing.
    UnknownApp(String),
    /// Not a pattern the server reads, or too large a one.
    BadPattern(String),
    /// The entry writes no grant.
    MatchesNothing,
    /// A grant this version has no permission for.
    UnknownGrant(AppGrant),
    /// Basics are ruled on one at a time.
    BasicsOneByOne,
    /// Everyone's rules always have a default.
    EveryoneNeedsADefault,
    /// A bound was reached; which one.
    Limit(String),
}
