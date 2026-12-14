//! The closed grant enum (contract formats §1). Read-only in v1. An unknown id is refused, never
//! ignored, so an app cannot ask for something the person is not shown.

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::collections::BTreeSet;
use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Grant {
    Profile,
    ProfilePicture,
    Workspace,
    Renew,
    Identity,
    MembersRead,
    TreeRead,
}

/// Every grant, in wire order. `Grant::id` and `Grant::from_id` are checked against it.
pub const ALL_GRANTS: [Grant; 7] = [
    Grant::Profile,
    Grant::ProfilePicture,
    Grant::Workspace,
    Grant::Renew,
    Grant::Identity,
    Grant::MembersRead,
    Grant::TreeRead,
];

impl Grant {
    pub fn id(self) -> &'static str {
        match self {
            Self::Profile => "profile",
            Self::ProfilePicture => "profile.picture",
            Self::Workspace => "workspace",
            Self::Renew => "renew",
            Self::Identity => "identity",
            Self::MembersRead => "members.read",
            Self::TreeRead => "tree.read",
        }
    }

    pub fn from_id(id: &str) -> Result<Self, GrantError> {
        ALL_GRANTS
            .into_iter()
            .find(|grant| grant.id() == id)
            .ok_or_else(|| GrantError::Unknown(id.to_string()))
    }
}

impl fmt::Display for Grant {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.id())
    }
}

impl Serialize for Grant {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.id())
    }
}

impl<'de> Deserialize<'de> for Grant {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let id = String::deserialize(d)?;
        Grant::from_id(&id).map_err(serde::de::Error::custom)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GrantError {
    Unknown(String),
    Repeated(Grant),
    Empty,
}

impl fmt::Display for GrantError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unknown(id) => write!(f, "`{id}` is not a grant"),
            Self::Repeated(grant) => write!(f, "`{grant}` is asked for twice"),
            Self::Empty => f.write_str("no grant is asked for"),
        }
    }
}

impl std::error::Error for GrantError {}

/// A space-separated grant list: at least one, every id known, none repeated.
pub fn parse_grant_list(text: &str) -> Result<BTreeSet<Grant>, GrantError> {
    let mut grants = BTreeSet::new();
    for id in text.split(' ') {
        let grant = Grant::from_id(id)?;
        if !grants.insert(grant) {
            return Err(GrantError::Repeated(grant));
        }
    }
    if grants.is_empty() {
        return Err(GrantError::Empty);
    }
    Ok(grants)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_id_reads_back_as_its_grant() {
        for grant in ALL_GRANTS {
            assert_eq!(Grant::from_id(grant.id()), Ok(grant));
        }
    }

    #[test]
    fn an_unknown_id_is_refused_not_dropped() {
        assert_eq!(
            parse_grant_list("profile email"),
            Err(GrantError::Unknown("email".into()))
        );
        assert!(parse_grant_list("").is_err());
        assert!(parse_grant_list("profile  renew").is_err());
        assert_eq!(
            parse_grant_list("renew renew"),
            Err(GrantError::Repeated(Grant::Renew))
        );
    }

    #[test]
    fn serde_uses_the_wire_id() {
        let json = serde_json::to_string(&Grant::ProfilePicture).unwrap();
        assert_eq!(json, "\"profile.picture\"");
        assert!(serde_json::from_str::<Grant>("\"messages\"").is_err());
    }
}
