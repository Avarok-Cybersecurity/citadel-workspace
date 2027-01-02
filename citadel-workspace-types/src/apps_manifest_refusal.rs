//! Why a manifest is refused.

use crate::apps_manifest::MAX_MANIFEST_BYTES;
use std::fmt;

/// Which field of a manifest is malformed, and how.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManifestRefusal {
    TooLarge,
    /// Not JSON, an unknown or duplicate field, a missing field, or a wrong type.
    Json(String),
    /// It asks for this capability, which a later release has.
    Newer(String),
    Format,
    Id,
    Version,
    Sdk(String),
    Publisher(String),
    Name,
    Summary,
    Description,
    Icon(String),
    Categories,
    Audience(String),
    Surfaces,
    Scopes,
    Capabilities(String),
    Limits(String),
    Artifact(String),
    PreviousVersions,
    Opens(String),
    Creates(String),
    Resources(String),
}

impl fmt::Display for ManifestRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::TooLarge => write!(f, "the manifest is larger than {MAX_MANIFEST_BYTES} bytes"),
            Self::Json(why) => write!(f, "the manifest is not a manifest: {why}"),
            Self::Newer(cap) => write!(
                f,
                "the app asks for `{cap}`, which this workspace does not have yet"
            ),
            Self::Sdk(why)
            | Self::Publisher(why)
            | Self::Icon(why)
            | Self::Audience(why)
            | Self::Capabilities(why)
            | Self::Limits(why)
            | Self::Artifact(why)
            | Self::Opens(why)
            | Self::Creates(why)
            | Self::Resources(why) => write!(f, "the manifest's {self:?} is refused: {why}"),
            other => write!(f, "the manifest's {other:?} field is malformed"),
        }
    }
}

impl std::error::Error for ManifestRefusal {}
