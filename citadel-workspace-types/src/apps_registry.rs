//! The App Registry's list (`GET /apps/list`) and a release (`GET /apps/r/<id>/<version>`), and the
//! pure rules every reader applies to them (decisions D3 and D5,
//! docs/plans/citadel-apps-encapsulation-3-registry.md §3.2 and §3.4).
//!
//! The list records, for each app id, the one author key the Registry Authority accepts for it,
//! every listed version with its manifest's digest, and the yanks. It is served as its exact text
//! beside the authority's signature over it; a reader verifies that first, then keeps the highest
//! `list_version` it has seen and refuses a lower one, so an old list cannot be replayed.

use citadel_app_id::{validate_app_id, AppVersion};
use citadel_app_signature::authority::verify_list;
use serde::{Deserialize, Serialize};
use std::fmt;
use ts_rs::TS;

/// The only list format there is.
pub const REGISTRY_LIST_FORMAT: u32 = 1;
/// The largest list read at all, before parsing.
pub const MAX_LIST_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(deny_unknown_fields)]
pub struct RegistryList {
    pub format: u32,
    /// Strictly increasing from one published list to the next.
    #[ts(type = "bigint")]
    pub list_version: u64,
    /// Ordered by id, each id once.
    pub apps: Vec<RegistryApp>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(deny_unknown_fields)]
pub struct RegistryApp {
    pub id: String,
    /// The ML-DSA-65 key the authority accepts as this app's author, 3904 lowercase hex characters.
    pub author_key: String,
    /// Ascending by version, each once.
    pub versions: Vec<ListedVersion>,
    pub yanked: Vec<Yank>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(deny_unknown_fields)]
pub struct ListedVersion {
    pub version: String,
    /// The SHA-256 of the manifest's exact bytes, 64 lowercase hex characters.
    pub manifest_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(deny_unknown_fields)]
pub struct Yank {
    pub version: String,
    pub reason: String,
}

/// `GET /apps/list`: the list's exact text and the authority's signature over its bytes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(deny_unknown_fields)]
pub struct SignedList {
    pub list: String,
    pub signature: String,
}

/// `GET /apps/r/<id>/<version>`: the manifest's exact text, the author's signature over it and
/// the authority's countersignature over both. Its files are at `/apps/a/<sha256>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(deny_unknown_fields)]
pub struct SignedRelease {
    pub manifest: String,
    pub author_signature: String,
    pub countersignature: String,
}

/// Why a list was not accepted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ListRefusal {
    /// The signature is not the authority's over these bytes.
    Signature(String),
    TooLarge,
    Json(String),
    Format,
    /// An app entry breaks a rule: bad id, key or version, out of order, or a yank of nothing.
    Entry(String),
    /// Older than, or the same as, a list this reader has already accepted.
    Replayed {
        seen: u64,
        offered: u64,
    },
}

impl fmt::Display for ListRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Signature(why) => write!(f, "the registry list's signature: {why}"),
            Self::TooLarge => write!(f, "the registry list is larger than {MAX_LIST_BYTES} bytes"),
            Self::Json(why) => write!(f, "the registry list is not a list: {why}"),
            Self::Format => write!(f, "the registry list's format is unknown"),
            Self::Entry(why) => write!(f, "the registry list is malformed: {why}"),
            Self::Replayed { seen, offered } => write!(
                f,
                "the registry list is version {offered}, not newer than {seen} already seen"
            ),
        }
    }
}

impl std::error::Error for ListRefusal {}

/// The list in `signed`, if `authority_key` signed exactly its bytes, it is well formed, and it is
/// newer than `seen` (the highest `list_version` this reader has accepted, if any).
pub fn accept_list(
    authority_key: &str,
    signed: &SignedList,
    seen: Option<u64>,
) -> Result<RegistryList, ListRefusal> {
    verify_list(authority_key, signed.list.as_bytes(), &signed.signature)
        .map_err(|why| ListRefusal::Signature(why.to_string()))?;
    let list = RegistryList::from_bytes(signed.list.as_bytes())?;
    match seen {
        Some(seen) if list.list_version <= seen => Err(ListRefusal::Replayed {
            seen,
            offered: list.list_version,
        }),
        _ => Ok(list),
    }
}

impl RegistryList {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, ListRefusal> {
        if bytes.len() > MAX_LIST_BYTES {
            return Err(ListRefusal::TooLarge);
        }
        let list: Self =
            serde_json::from_slice(bytes).map_err(|why| ListRefusal::Json(why.to_string()))?;
        list.validate()?;
        Ok(list)
    }

    pub fn validate(&self) -> Result<(), ListRefusal> {
        if self.format != REGISTRY_LIST_FORMAT {
            return Err(ListRefusal::Format);
        }
        let ids_ascend = self.apps.windows(2).all(|w| w[0].id < w[1].id);
        if !ids_ascend {
            return Err(ListRefusal::Entry(
                "apps are not in id order, each once".into(),
            ));
        }
        self.apps.iter().try_for_each(RegistryApp::validate)
    }

    pub fn app(&self, id: &str) -> Option<&RegistryApp> {
        self.apps.iter().find(|app| app.id == id)
    }

    /// The author key the authority records for `id`: the only key a release of it may be signed with.
    pub fn author_key_for(&self, id: &str) -> Option<&str> {
        self.app(id).map(|app| app.author_key.as_str())
    }
}

impl RegistryApp {
    fn validate(&self) -> Result<(), ListRefusal> {
        let refuse = |why: &str| Err(ListRefusal::Entry(format!("{}: {why}", self.id)));
        if validate_app_id(&self.id).is_err() {
            return refuse("not an app id");
        }
        if !crate::apps_manifest_check::lower_hex(&self.author_key, 3904) {
            return refuse("the author key is not 3904 lowercase hex characters");
        }
        let mut parsed = Vec::with_capacity(self.versions.len());
        for listed in &self.versions {
            let Ok(version) = AppVersion::parse(&listed.version) else {
                return refuse("a version is not MAJOR.MINOR.PATCH");
            };
            if !crate::apps_manifest_check::lower_hex(&listed.manifest_sha256, 64) {
                return refuse("a manifest digest is not 64 lowercase hex characters");
            }
            parsed.push(version);
        }
        if self.versions.is_empty() || !parsed.windows(2).all(|w| w[0] < w[1]) {
            return refuse("versions are empty, or not ascending each once");
        }
        let yanks_listed = self
            .yanked
            .iter()
            .all(|y| self.listed(&y.version).is_some());
        if !yanks_listed
            || !crate::apps_manifest_check::distinct(self.yanked.iter().map(|y| &y.version))
        {
            return refuse("a yank names a version not listed, or twice");
        }
        Ok(())
    }

    pub fn listed(&self, version: &str) -> Option<&ListedVersion> {
        self.versions.iter().find(|v| v.version == version)
    }

    pub fn is_yanked(&self, version: &str) -> bool {
        self.yanked.iter().any(|y| y.version == version)
    }

    /// The highest listed version that is not yanked: what an install should move to.
    pub fn latest(&self) -> Option<&ListedVersion> {
        self.versions
            .iter()
            .rev()
            .find(|v| !self.is_yanked(&v.version))
    }
}
