//! Where the manifest an install or update takes comes from: the offer an `Install`, `Update` or
//! `AskToInstall` carries (`apps_protocol`).

use citadel_internal_service_types::plaintext_debug_fmt;
use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Where the manifest an install or update takes comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum ListingOffer {
    /// This workspace's registry entry (`Published { entry_id }`), at its current version.
    Registry { entry_id: String },
    /// A signed manifest the installer holds: a global catalogue listing the client verified,
    /// or the installer's own. The server verifies the signature and the artifact itself.
    Signed {
        #[debug(with = plaintext_debug_fmt)]
        #[ts(type = "Uint8Array")]
        #[serde(with = "citadel_internal_service_types::wire_bytes")]
        manifest_bytes: Vec<u8>,
        /// The `app.mldsa.sig` text.
        signature: String,
    },
    /// A release from the App Registry with the list it is named in (`CountersignedOffer`).
    Countersigned(Box<CountersignedOffer>),
}

/// A release from the App Registry (`GET /apps/r/<id>/<version>`) with the list it is named in
/// (`GET /apps/list`). The server verifies both against the pinned Registry Authority key, then
/// the author against the key the list records for the app (apps_registry.rs).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CountersignedOffer {
    #[debug(with = plaintext_debug_fmt)]
    #[ts(type = "Uint8Array")]
    #[serde(with = "citadel_internal_service_types::wire_bytes")]
    pub manifest_bytes: Vec<u8>,
    pub author_signature: String,
    pub countersignature: String,
    pub list: crate::apps_registry::SignedList,
}
