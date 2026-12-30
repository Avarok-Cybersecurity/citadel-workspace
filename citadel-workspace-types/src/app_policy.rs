//! A workspace's rules about apps: what everyone, a role, or one person may let an app do. One
//! record, stored whole. What each entry allows or blocks is written into it as grants when it is
//! saved, so the check (`app_policy_decide`) is a lookup and the history shows every grant that
//! ever entered or left. How an entry was made (an app, a pattern, a category) is kept beside
//! them, for the person who reads it later.
//!
//! A workspace with no record has not been set up, and decides about apps by its members' roles.

use crate::app_grant::AppGrant;
use crate::apps::GrantCategory;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PolicyEffect {
    Allow,
    Block,
}

/// What a grant nobody ruled on is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PolicyMode {
    /// Every app may run, with what the grant table calls everyday; the rest is blocked.
    Everyday,
    /// No app runs until it is allowed. Basics are allowed: the lock is the app's identity.
    Locked,
}

/// Whom a layer of rules is for. The closest layer that says anything decides.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PolicySubject {
    Everyone,
    /// Whoever holds this role, by its id.
    Role(String),
    /// This account.
    Member(String),
}

/// How an entry was made.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PolicySelector {
    App(String),
    Pattern(String),
    Category(GrantCategory),
    Grants,
}

/// One rule as someone made it, and the grants it wrote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PolicyEntry {
    pub id: String,
    pub selector: PolicySelector,
    pub effect: PolicyEffect,
    pub grants: BTreeSet<AppGrant>,
    /// For an app: the rule is about apps like it too (`DraftSelector::App::like`).
    pub like: Option<BTreeSet<GrantCategory>>,
    /// Also takes in what matches later, when the server first meets it.
    pub standing: bool,
    pub by: String,
    #[ts(type = "bigint")]
    pub at_ms: u64,
}

/// The rules for one subject. A layer with a default is final for whoever it covers.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PolicyLayer {
    pub default: Option<PolicyMode>,
    pub entries: Vec<PolicyEntry>,
}

impl PolicyLayer {
    pub fn is_empty(&self) -> bool {
        self.default.is_none() && self.entries.is_empty()
    }
}

/// What the person who set the rules up chose.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum SetupChoice {
    /// "Can do everything most apps will need."
    MostApps,
    /// "No app runs unless I allow it."
    LockedDown,
    /// "Please choose for me": the same rules as `MostApps`.
    ChooseForMe,
    /// Set up by hand, on this default.
    Myself(PolicyMode),
}

impl SetupChoice {
    pub fn default_mode(self) -> PolicyMode {
        match self {
            Self::MostApps | Self::ChooseForMe => PolicyMode::Everyday,
            Self::LockedDown => PolicyMode::Locked,
            Self::Myself(mode) => mode,
        }
    }
}

/// Who set the rules up, once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PolicySetup {
    pub by: String,
    #[ts(type = "bigint")]
    pub at_ms: u64,
    pub choice: SetupChoice,
    /// The page's own id for the request, so the same request sent again is not a second setup.
    pub request_id: String,
}

/// The rules. Every save raises `revision`, from 1 at setup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AppPolicy {
    pub revision: u32,
    /// The `GRANT_TABLE_VERSION` the rules were last saved under.
    pub table_version: u32,
    pub setup: PolicySetup,
    /// Always has a default.
    pub everyone: PolicyLayer,
    /// By role id.
    pub roles: BTreeMap<String, PolicyLayer>,
    /// By username.
    pub members: BTreeMap<String, PolicyLayer>,
}

impl AppPolicy {
    pub fn layer(&self, subject: &PolicySubject) -> Option<&PolicyLayer> {
        match subject {
            PolicySubject::Everyone => Some(&self.everyone),
            PolicySubject::Role(id) => self.roles.get(id),
            PolicySubject::Member(username) => self.members.get(username),
        }
    }

    /// Replace `subject`'s layer; an empty role or person layer is no layer.
    pub fn set_layer(&mut self, subject: &PolicySubject, layer: PolicyLayer) {
        let (layers, key) = match subject {
            PolicySubject::Everyone => {
                self.everyone = layer;
                return;
            }
            PolicySubject::Role(id) => (&mut self.roles, id),
            PolicySubject::Member(username) => (&mut self.members, username),
        };
        if layer.is_empty() {
            layers.remove(key);
        } else {
            layers.insert(key.clone(), layer);
        }
    }

    /// Every subject with a layer.
    pub fn subjects(&self) -> Vec<PolicySubject> {
        let roles = self.roles.keys().cloned().map(PolicySubject::Role);
        let members = self.members.keys().cloned().map(PolicySubject::Member);
        std::iter::once(PolicySubject::Everyone)
            .chain(roles)
            .chain(members)
            .collect()
    }
}
