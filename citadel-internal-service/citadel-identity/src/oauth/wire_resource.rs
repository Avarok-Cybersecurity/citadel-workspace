//! The JSON of userinfo, introspect and the pop-up's messages (contract §2.3, §4, §5).

use super::grants::Grant;
use super::wire::ReasonCode;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// `workspace` in userinfo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceInfo {
    pub name: String,
    pub canonical_domain: String,
    /// The member's role id in the workspace.
    pub role: String,
}

/// One entry of `members` in userinfo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MemberInfo {
    pub preferred_username: String,
    pub name: String,
}

/// One entry of `tree` in userinfo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NodeInfo {
    pub id: String,
    pub parent_id: Option<String>,
    pub name: String,
}

/// `GET userinfo` (contract §4): each optional field present only with its grant.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UserinfoResponse {
    pub sub: String,
    pub iss: String,
    pub aud: String,
    pub grants: BTreeSet<Grant>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preferred_username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub picture: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace: Option<WorkspaceInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub citadel_idfp: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub members: Option<Vec<MemberInfo>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tree: Option<Vec<NodeInfo>>,
}

/// `POST introspect` (contract §5).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum IntrospectResponse {
    Active {
        active: True,
        sub: String,
        aud: String,
        grants: BTreeSet<Grant>,
        exp: u64,
        iss: String,
    },
    Inactive {
        active: False,
    },
}

/// `true`, and nothing else, on the wire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "bool", into = "bool")]
pub struct True;
/// `false`, and nothing else, on the wire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "bool", into = "bool")]
pub struct False;

impl TryFrom<bool> for True {
    type Error = &'static str;
    fn try_from(value: bool) -> Result<Self, Self::Error> {
        value.then_some(True).ok_or("expected true")
    }
}
impl From<True> for bool {
    fn from(_: True) -> bool {
        true
    }
}
impl TryFrom<bool> for False {
    type Error = &'static str;
    fn try_from(value: bool) -> Result<Self, Self::Error> {
        (!value).then_some(False).ok_or("expected false")
    }
}
impl From<False> for bool {
    fn from(_: False) -> bool {
        false
    }
}

/// The pop-up's messages to its opener (contract §2.3, web_message).
pub const POPUP_HELLO: &str = "citadel-oauth-hello";
pub const POPUP_ACK: &str = "citadel-oauth-ack";
pub const POPUP_RESULT: &str = "citadel-oauth-result";

/// What the pop-up posts, and the library's ack, by `type`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", deny_unknown_fields)]
pub enum PopupMessage {
    #[serde(rename = "citadel-oauth-hello")]
    Hello { state: String },
    #[serde(rename = "citadel-oauth-ack")]
    Ack { state: String },
    /// Exactly one of `code` and `error` (`error` is `access_denied` when the person declined).
    #[serde(rename = "citadel-oauth-result")]
    Result {
        state: String,
        iss: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        code: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<ReasonCode>,
    },
}
