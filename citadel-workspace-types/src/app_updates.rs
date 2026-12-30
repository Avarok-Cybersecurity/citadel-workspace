//! How an install gets newer versions (`AppsRequest::Updates`). The server takes a patch
//! (x.y.Z) that asks for nothing more by itself; anything else is offered to those who may
//! update the install, who take it with `AppsRequest::Update`.

use crate::app_grant::AppGrant;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AppUpdatesRequest {
    /// The installs the caller may update: how each is updated, and what is offered.
    List,
    /// By whoever may update the install.
    SetMode {
        install_id: String,
        mode: UpdateMode,
    },
    /// The caller was told of `version`: do not tell them again. It stays offered.
    Told { install_id: String, version: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum UpdateMode {
    /// The server takes patches that ask for nothing more. What every install starts with.
    Automatic,
    /// Every newer version waits for someone to take it.
    AskFirst,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AppUpdatesResponse {
    Installs(Vec<InstallUpdates>),
    /// What `SetMode` or `Told` made of the install.
    Saved(InstallUpdates),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InstallUpdates {
    pub install_id: String,
    pub mode: UpdateMode,
    pub offer: Option<UpdateOffer>,
}

/// A newer version somebody has to take.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UpdateOffer {
    pub version: String,
    pub why: OfferReason,
    /// What it asks for that the version the install runs does not.
    pub adds: BTreeSet<AppGrant>,
    /// Whether to tell the caller: false once they were told, or if they went back from it.
    pub tell: bool,
}

/// Why the server did not take a newer version by itself: the first of these that holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum OfferReason {
    /// Another key signed it.
    OtherSigner,
    AsksForMore,
    Major,
    Minor,
    /// Someone went back from this version.
    WentBack,
    /// The install is set to `AskFirst`.
    AskFirst,
    /// A patch the server takes by itself and has not yet.
    NotYetTaken,
}
