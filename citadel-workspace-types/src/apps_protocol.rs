//! The apps requests a member sends the workspace server. The answers are `apps_responses`.
//!
//! Every byte field prints only its length when a request is logged: manifests, artifacts,
//! host calls and internal-HTTP frames are the app's data.

use crate::apps::peer::PeerDirection;
use crate::apps::{Capability, InstallScope};
use crate::apps_social::AskDecision;
use citadel_internal_service_types::plaintext_debug_fmt;
use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Artifacts and uploads travel in chunks of at most this many bytes. A chunk's bytes are a
/// JSON array of numbers on the wire, up to four characters a byte, so 256 KiB keeps one
/// request near 1 MiB, far under a tenant's `max_frame_bytes` (`billing/tiers.json`).
pub const ARTIFACT_CHUNK_BYTES: u32 = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AppsRequest {
    /// The global catalogue, and this workspace's listings whose audience admits the caller.
    ListCatalogue,
    /// One listing; `Unavailable` for one the caller may not see, as for one that is not there.
    GetListing { app_id: String },
    /// The installs that reach the caller, and those they installed.
    ListInstalls,
    /// Register an app in this workspace's registry (`AppPublish`), its audience not global.
    /// The artifact is uploaded first with `UploadArtifactChunk`.
    Publish {
        #[debug(with = plaintext_debug_fmt)]
        #[ts(type = "Uint8Array")]
        #[serde(with = "citadel_internal_service_types::wire_bytes")]
        manifest_bytes: Vec<u8>,
        /// The `app.mldsa.sig` text.
        signature: String,
    },
    /// One chunk of an artifact the caller uploads rather than the server fetching it.
    UploadArtifactChunk {
        sha256: String,
        index: u32,
        total_chunks: u32,
        #[debug(with = plaintext_debug_fmt)]
        #[ts(type = "Uint8Array")]
        #[serde(with = "citadel_internal_service_types::wire_bytes")]
        bytes: Vec<u8>,
    },
    /// Install a listed app. `granted` is what the installer consents to, at most what the
    /// manifest asks; `pinned_publisher_key` is the key the consent screen showed. `app_id` and
    /// `version` must be the listing's.
    Install {
        app_id: String,
        version: String,
        listing: ListingOffer,
        scope: InstallScope,
        granted: Vec<Capability>,
        pinned_publisher_key: String,
        /// Write the app into the scope node's required-apps header (`AppManage` and `EditMdx`
        /// on the node, `Node` or `NodeTree` scope only).
        inject_requirement: bool,
    },
    /// By the installer or `AppManage`. `purge_storage` must be said either way.
    Uninstall {
        install_id: String,
        purge_storage: bool,
    },
    /// Take a newer version from `listing` (the install's own registry entry, or a newer signed
    /// manifest for an install that came from one) if nothing new is asked; otherwise the
    /// install waits in `NeedsConsent`, still running the version it has.
    Update {
        install_id: String,
        listing: ListingOffer,
    },
    /// `AppManage`: back to the recorded previous release.
    Rollback { install_id: String },
    /// Accept the version an install is waiting on, with this grant, signed by this key (the one
    /// the consent screen showed).
    Consent {
        install_id: String,
        version: String,
        granted: Vec<Capability>,
        pinned_publisher_key: String,
    },
    /// Hide (or show again) an install for the caller only. It is not uninstalled.
    SetDisabledForMe { install_id: String, disabled: bool },
    /// What the caller allows of an install's peer-to-peer and topic capabilities, all three
    /// said at once.
    SetPeerConsentForMe {
        install_id: String,
        serve: bool,
        call: bool,
        topics: bool,
    },
    /// Stop (or let again) one member of this install reaching the caller peer to peer or
    /// joining the caller's topic groups.
    SetPeerBlockedForMe {
        install_id: String,
        username: String,
        blocked: bool,
    },
    /// The serving or calling host asks whether the peer on the session `peer_cid` may reach it
    /// (or be reached) for `install_id`, the asker's own install, which both ends share. One
    /// refusal, `NoHost`, for every reason.
    AuthorizePeer {
        install_id: String,
        #[ts(type = "bigint")]
        peer_cid: u64,
        direction: PeerDirection,
    },
    /// The Citadel group a topic of `install_id` rides: read it (`claim` None), or record the
    /// one the caller's agent just created if none is recorded yet. Apps cannot write it.
    /// `replaces`: the recorded group the caller's agent was told no longer exists (its last
    /// member left); `claim` is recorded in its place only while that group is still the one
    /// recorded, so of two members replacing the same ended group the first one stands.
    TopicGroup {
        install_id: String,
        topic: String,
        claim: Option<String>,
        replaces: Option<String>,
    },
    /// One chunk of a stored artifact, by digest.
    FetchArtifact { sha256: String, index: u32 },
    /// The signed manifest of an install's running release, and of the one it waits on, so the
    /// client verifies the signature itself before it instantiates anything.
    GetRelease { install_id: String },
    /// The caller's agent asks what `install_id` may reach from the caller's machine (`net.host`).
    /// `tag` is the agent's own, echoed in the answer so it can match one to its question.
    HostNetGrant {
        install_id: String,
        #[ts(type = "bigint")]
        tag: u64,
    },
    /// `AppManage`: the apps audit log, newest first, a page after `before_ms` if given.
    ListAudit {
        #[ts(type = "bigint | null")]
        before_ms: Option<u64>,
    },
    /// Ask whoever holds `AppManage` to install `app_id` where `node_id` needs it.
    RequestInstall { app_id: String, node_id: String },
    /// Ask the members who could install the listed app at `scope` to install it there. The
    /// server reads the app's name and capabilities from the signed listing and stamps who asked.
    AskToInstall {
        listing: ListingOffer,
        scope: InstallScope,
        note: String,
    },
    /// The asks the caller made, and the asks they could answer now.
    ListInstallAsks,
    /// Answer an open ask the caller could install as asked.
    AnswerInstallAsk {
        ask_id: String,
        decision: AskDecision,
    },
    /// Rate (and review) an app an install of which concerns the caller; replaces their own.
    RateApp {
        app_id: String,
        stars: u8,
        text: String,
    },
    /// This workspace's reviews of `app_id`, newest first.
    ListReviews { app_id: String },
    /// Remove `author`'s review of `app_id`: the author themselves, or `AppManage`.
    RemoveReview { app_id: String, author: String },
    /// Every app's rating in this workspace.
    ListRatings,
    /// A server-backed host call from a running app: CBOR of the SDK's `HostCall`.
    Call {
        install_id: String,
        #[debug(with = plaintext_debug_fmt)]
        #[ts(type = "Uint8Array")]
        #[serde(with = "citadel_internal_service_types::wire_bytes")]
        call: Vec<u8>,
    },
    /// The caller's host serves this install's routes until `until_ms` (repeated while mounted).
    AdvertiseService {
        install_id: String,
        /// The running instance advertising (one session may run several of one install): the
        /// session serves the install while any of its instances is advertised.
        instance: String,
        /// Hex sha256 of the route list served.
        routes_digest: String,
        #[ts(type = "bigint")]
        until_ms: u64,
    },
    /// The instance ended (its app closed): it no longer advertises the install. When no other
    /// instance of the caller's session does, the relayed streams this session serves for the
    /// install end too, and their callers are sent `Cancel { Closed }`.
    WithdrawService {
        install_id: String,
        instance: String,
    },
    /// Relay one internal-HTTP frame (CBOR of `citadel_ihttp_types::IhttpFrame`) through the
    /// server, when there is no P2P session or the address is a scope.
    IhttpSend {
        from_install_id: String,
        to: IhttpAddress,
        #[debug(with = plaintext_debug_fmt)]
        #[ts(type = "Uint8Array")]
        #[serde(with = "citadel_internal_service_types::wire_bytes")]
        frame: Vec<u8>,
    },
    /// A peer group's member joined (`member`) or left: every `GroupChat` install for
    /// `group_id` the caller is named in (every one, for an apps manager) reaches them from now
    /// on, or no longer does. The kernel cannot see a peer group, so only an install's installer
    /// or an apps manager may say this of anyone; a member may say only that they left. A joiner
    /// must be inside the app's audience; an installer who leaves hands the install to the
    /// earliest-joined member left.
    SetGroupChatMember {
        group_id: String,
        username: String,
        member: bool,
    },
}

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

/// Where an internal-HTTP request goes.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum IhttpAddress {
    /// This member's host serving `app_id`.
    User { app_id: String, username: String },
    /// Any host currently serving `app_id` for this install scope.
    Scope { app_id: String, scope_key: String },
}

/// Who sent a relayed frame, stamped by the server from the session, never by an app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct IhttpFrom {
    pub username: String,
    #[ts(type = "bigint")]
    pub cid: u64,
    pub app_id: String,
    pub install_id: String,
}
