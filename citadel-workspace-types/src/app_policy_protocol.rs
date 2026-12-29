//! Reading, previewing and editing a workspace's rules about apps (`app_policy`), carried by
//! `AppsRequest::AppPolicy`; the answers are `app_policy_answers`. Sent only to a server whose
//! `ServerCapabilities` say `app_policy`.
//!
//! Editing takes `ManageRoles`, and below that the roles' own ladder: a role's or a person's
//! rules only below one's own position, never one's own, and everyone's by any holder. An edit
//! names the revision it was made on and is refused as `Stale` on any other. An answer lost on
//! the way is asked for again with the same `request_id`, and is not a second edit.

use crate::app_grant::AppGrant;
use crate::app_policy::{PolicyEffect, PolicyMode, PolicySubject, SetupChoice};
use crate::apps::GrantCategory;
use crate::apps_offer::ListingOffer;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use ts_rs::TS;

/// The most apps one `CheckForMe` asks about.
pub const MAX_CHECKED_APPS: usize = 64;
/// The most changes one `ListChanges` answers with.
pub const MAX_LISTED_CHANGES: u32 = 50;
/// The most entries one subject's rules hold.
pub const MAX_LAYER_ENTRIES: usize = 512;
/// The most grants one entry writes.
pub const MAX_ENTRY_GRANTS: usize = 4096;
/// The most standing entries in all the rules: each is matched again as apps are met.
pub const MAX_STANDING_ENTRIES: usize = 32;
/// The most bytes the rules take, stored whole.
pub const MAX_POLICY_BYTES: usize = 256 * 1024;
/// The longest `request_id`.
pub const MAX_REQUEST_ID_BYTES: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AppPolicyRequest {
    /// The rules, and the apps the server knows. `ManageRoles`.
    Get,
    /// Whether the caller may use these apps, by the caller's own rules. Anyone.
    CheckForMe { apps: Vec<AppRef> },
    /// What `draft` would do, saving nothing. Whoever could save it.
    Preview {
        base_revision: u32,
        draft: PolicyDraft,
    },
    Set {
        base_revision: u32,
        change: PolicyChange,
        request_id: String,
    },
    /// The first setup, taken once: whoever finishes first. `ManageRoles`.
    CompleteSetup {
        setup: SetupDraft,
        request_id: String,
    },
    /// The changes before `before_revision` (the newest if absent), newest first. `ManageRoles`.
    ListChanges {
        before_revision: Option<u32>,
        limit: u32,
    },
    /// Put the rules of `to_revision` back, as a new revision. Takes the right to edit every
    /// subject whose rules that changes.
    Restore {
        base_revision: u32,
        to_revision: u32,
        request_id: String,
    },
}

/// An app someone asks about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AppRef {
    /// The release an install that concerns the caller runs, by install id.
    Install(String),
    Listing(ListingOffer),
}

/// Edits to one subject's rules, all or none: removals first, then additions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PolicyChange {
    pub subject: PolicySubject,
    pub add: Vec<EntryDraft>,
    /// PolicyEntry ids.
    pub remove: Vec<String>,
    /// Absent: the default stays as it is.
    pub default: Option<DefaultChange>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum DefaultChange {
    To(PolicyMode),
    /// No default of its own: the next layer decides. Refused for everyone's rules.
    Inherit,
}

/// A rule to add. The server works out the grants it writes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EntryDraft {
    pub effect: PolicyEffect,
    pub selector: DraftSelector,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum DraftSelector {
    /// Blocked: the app's identity alone. Allowed: its identity and all it asks for.
    App {
        app_id: String,
        /// The listing to read what it asks for from, for an app the server does not know yet.
        listing: Option<ListingOffer>,
        /// Also apps like this one. Blocked: everything this app asks for that is off until
        /// someone decides, and all it asks for in these categories (never Basics), for every
        /// app. Allowed (with no category): every app that needs nothing this one does not.
        like: Option<BTreeSet<GrantCategory>>,
    },
    /// Every grant the server knows that matches; with `standing`, those it meets later too.
    Pattern {
        text: String,
        standing: bool,
    },
    /// Every permission in the category. Not Basics: those one at a time.
    Category(GrantCategory),
    Grants(BTreeSet<AppGrant>),
}

/// The first setup of the rules.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetupDraft {
    pub choice: SetupChoice,
    /// Allow what the apps that run today use. Never device-to-device serving, which stays off
    /// until someone allows it by name.
    pub keep_installed: bool,
    /// Citadel's own apps not to allow, by app id. The rest get entries of their own.
    pub leave_out: BTreeSet<String>,
    /// Rules for everyone, beside the ones the choice writes.
    pub add: Vec<EntryDraft>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PolicyDraft {
    Setup(SetupDraft),
    Change(PolicyChange),
    Restore { to_revision: u32 },
}
