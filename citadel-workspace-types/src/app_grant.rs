//! A grant: one thing an app can be allowed. Its identity (`app:<id>`), one permission by its
//! capability name (`nodes.read`), or one parameter of a permission that takes them
//! (`net.host:api.github.com:443`, `net.server:<host>:<port>`, `citadel.session:<domain>`,
//! `ihttp.call:<app id>`). The bare name of a permission with parameters is its family: every
//! parameter, present and future.
//!
//! `AppGrant::parse` is the only way to make one from text, so two grants are the same grant exactly
//! when their bytes are the same. A grant is not tied to an app: allowing one host lets every
//! allowed app that asks for it reach that host; the identity grant is what decides per app.

use crate::apps::GrantCategory;
use crate::apps::{takes_hosts, Capability};
use crate::apps_manifest_session::{is_canonical_server, takes_servers};
use citadel_app_id::validate_app_id;
use citadel_app_net_policy::AllowedHost;
use serde::{Deserialize, Serialize};
use std::fmt;
use ts_rs::TS;

/// The longest grant, in bytes: the longest host (253) with its port under the longest name.
pub const MAX_GRANT_BYTES: usize = 280;
const APP_PREFIX: &str = "app:";

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, TS)]
#[ts(export, type = "string")]
#[serde(try_from = "String", into = "String")]
pub struct AppGrant(String);

/// Why a text is not a grant.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GrantFault {
    /// Empty, longer than `MAX_GRANT_BYTES`, or a character outside `a-z 0-9 . _ : / -`.
    Form,
    /// `app:` and something that is not an app id.
    AppId,
    /// A parameter on a permission that takes none.
    TakesNone(Capability),
    /// A parameter the permission does not take: a host without its port, a domain that is not
    /// canonical, an app id that is not one.
    Parameter(Capability),
}

impl fmt::Display for GrantFault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Form => write!(f, "not a grant"),
            Self::AppId => write!(f, "not an app id"),
            Self::TakesNone(cap) => write!(f, "{} takes no parameter", cap.name()),
            Self::Parameter(cap) => write!(f, "not a parameter of {}", cap.name()),
        }
    }
}

/// What a grant names.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GrantKind<'a> {
    App(&'a str),
    /// A permission, whole: with every parameter if it takes them.
    Permission(Capability),
    Parameter(Capability, &'a str),
}

/// Whether grants of `cap` name a parameter: a host and port, a server's domain, or an app id.
pub fn takes_parameter(cap: Capability) -> bool {
    takes_hosts(cap) || takes_servers(cap) || cap == Capability::IhttpCall
}

fn is_parameter_of(cap: Capability, text: &str) -> bool {
    if takes_hosts(cap) {
        AllowedHost::parse(text).is_ok_and(|entry| entry.port.is_some())
    } else if takes_servers(cap) {
        is_canonical_server(text)
    } else {
        cap == Capability::IhttpCall && validate_app_id(text).is_ok()
    }
}

impl AppGrant {
    /// `text` as a grant, its letters lowercased. A name no capability of this version has is
    /// read, and names nothing (`kind`): rules written by a newer server stay readable.
    pub fn parse(text: &str) -> Result<Self, GrantFault> {
        let grant = Self(text.to_ascii_lowercase());
        let ok = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._:/-".contains(&b);
        let bytes = grant.0.as_bytes();
        if bytes.is_empty() || bytes.len() > MAX_GRANT_BYTES || !bytes.iter().all(|b| ok(*b)) {
            return Err(GrantFault::Form);
        }
        if let Some(id) = grant.0.strip_prefix(APP_PREFIX) {
            validate_app_id(id).map_err(|_| GrantFault::AppId)?;
        } else if let Some((name, parameter)) = grant.0.split_once(':') {
            if let Some(cap) = Capability::from_name(name) {
                if !takes_parameter(cap) {
                    return Err(GrantFault::TakesNone(cap));
                }
                if !is_parameter_of(cap, parameter) {
                    return Err(GrantFault::Parameter(cap));
                }
            }
        }
        Ok(grant)
    }

    pub fn app(id: &str) -> Result<Self, GrantFault> {
        Self::parse(&format!("{APP_PREFIX}{id}"))
    }

    pub fn permission(cap: Capability) -> Self {
        Self(cap.name().to_string())
    }

    pub fn parameter(cap: Capability, parameter: &str) -> Result<Self, GrantFault> {
        Self::parse(&format!("{}:{parameter}", cap.name()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// What this names; None for a name this version does not know.
    pub fn kind(&self) -> Option<GrantKind<'_>> {
        if let Some(id) = self.0.strip_prefix(APP_PREFIX) {
            return Some(GrantKind::App(id));
        }
        match self.0.split_once(':') {
            None => Capability::from_name(&self.0).map(GrantKind::Permission),
            Some((name, parameter)) => {
                Capability::from_name(name).map(|cap| GrantKind::Parameter(cap, parameter))
            }
        }
    }

    /// The permission this is, or is a parameter of.
    pub fn capability(&self) -> Option<Capability> {
        match self.kind()? {
            GrantKind::App(_) => None,
            GrantKind::Permission(cap) | GrantKind::Parameter(cap, _) => Some(cap),
        }
    }

    /// For one parameter, the grant of every parameter of the same permission.
    pub fn family(&self) -> Option<AppGrant> {
        match self.kind()? {
            GrantKind::Parameter(cap, _) => Some(Self::permission(cap)),
            GrantKind::App(_) | GrantKind::Permission(_) => None,
        }
    }

    pub fn category(&self) -> Option<GrantCategory> {
        self.capability().map(Capability::category)
    }
}

impl TryFrom<String> for AppGrant {
    type Error = GrantFault;
    fn try_from(text: String) -> Result<Self, GrantFault> {
        Self::parse(&text)
    }
}

impl From<AppGrant> for String {
    fn from(grant: AppGrant) -> Self {
        grant.0
    }
}

impl fmt::Display for AppGrant {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}
