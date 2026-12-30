//! A node's published page: a second page beside its internal one, for people outside the
//! workspace.
//!
//! The internal page (`mdx_content`) and this one never meet: the draft here is its own type in its
//! own record, and only a draft can be published. Saving a draft publishes nothing. The node's page
//! on the web is the release that was published last, or none; earlier releases are kept, so one
//! can be put back.
//!
//! `EditPublishPage` sees and saves the draft; `PublishPage` publishes it, puts an earlier release
//! back and takes the page down. Neither implies the other, nor `ViewContent` or `EditMdx`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// The most files one page may have, and the most bytes they may hold together.
pub const MAX_PUBLISH_FILES: usize = 32;
pub const MAX_PUBLISH_BYTES: usize = 512 * 1024;
/// The longest title and description, in characters.
pub const MAX_PUBLISH_TITLE_CHARS: usize = 80;
pub const MAX_PUBLISH_DESCRIPTION_CHARS: usize = 200;
/// The releases kept per node, the published one among them.
pub const MAX_KEPT_RELEASES: usize = 20;
/// The latest changes to what visitors see that are kept per node.
pub const MAX_PUBLISH_EVENTS: usize = 50;

/// One text file of a page. `path` is within the page: `index.html`, `css/site.css`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PublishFile {
    pub path: String,
    pub text: String,
}

/// What an author edits: everything about the page but who saved it and when.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PublishContent {
    /// The page's name in a browser tab and in search results.
    pub title: String,
    /// One sentence for search results; may be empty.
    pub description: String,
    /// `index.html` among them.
    pub files: Vec<PublishFile>,
}

/// A saved draft. `hash` names exactly this content: publishing names it, so what is published is
/// what the person saw.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PublishDraft {
    pub content: PublishContent,
    pub hash: String,
    pub by: String,
    /// Unix seconds.
    #[ts(type = "bigint")]
    pub at: u64,
}

/// A release, without its files.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReleaseSummary {
    /// The release's hash: its files, who published it and when.
    pub id: String,
    /// The hash of the draft it was made from.
    pub draft_hash: String,
    pub title: String,
    pub by: String,
    /// Unix seconds.
    #[ts(type = "bigint")]
    pub at: u64,
}

/// A change to what visitors see.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PublishAction {
    Published,
    /// An earlier release was put back.
    PutBack,
    TakenDown,
}

/// Who changed what visitors see, and when. `release` is the one put up or taken down, whole: it
/// may no longer be kept. `None` when the page was taken down with nothing published.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PublishEvent {
    pub action: PublishAction,
    pub release: Option<ReleaseSummary>,
    pub by: String,
    /// Unix seconds.
    #[ts(type = "bigint")]
    pub at: u64,
}

/// The two addresses a published page has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PublishAddresses {
    /// Under the workspace's own name: what people are given.
    pub page: String,
    /// On the domain published pages run on.
    pub direct: String,
}

/// Whether this workspace has somewhere to publish to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PublishPlace {
    At(PublishAddresses),
    /// The server has no address for published pages; drafts can still be saved.
    NotSetUp,
}

/// Whether the published release is the one people are served.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PublishHealth {
    /// Nothing is published, and nothing is served.
    Down,
    /// People see the published release.
    Up,
    /// What people see is not what the workspace last published: publish or take down again.
    Differs,
    /// The server that shows pages did not answer.
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PublishLimits {
    pub max_bytes: u32,
    pub max_title_chars: u32,
    pub max_description_chars: u32,
    pub max_releases: u32,
}

/// A node's published page as someone who may edit or publish it sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PublishingState {
    pub node_id: String,
    pub draft: Option<PublishDraft>,
    /// The release people see, by id; one of `releases`.
    pub live: Option<String>,
    pub health: PublishHealth,
    /// Newest first.
    pub releases: Vec<ReleaseSummary>,
    /// Newest first: the last `MAX_PUBLISH_EVENTS`.
    pub history: Vec<PublishEvent>,
    pub place: PublishPlace,
    pub limits: PublishLimits,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PublishingRequest {
    /// `EditPublishPage` or `PublishPage`.
    Read { node_id: String },
    /// `EditPublishPage`. `replaces` is the hash of the draft the author started from (`None` for
    /// none), so a save never lands on somebody else's.
    SaveDraft {
        node_id: String,
        content: PublishContent,
        replaces: Option<String>,
    },
    /// `PublishPage`. Publishes the saved draft whose hash this is.
    Publish { node_id: String, draft_hash: String },
    /// `PublishPage`. Puts a kept release back.
    Restore { node_id: String, release_id: String },
    /// `PublishPage`. Takes the page down; its draft and releases stay.
    TakeDown { node_id: String },
}

impl PublishingRequest {
    pub fn node_id(&self) -> &str {
        match self {
            Self::Read { node_id }
            | Self::SaveDraft { node_id, .. }
            | Self::Publish { node_id, .. }
            | Self::Restore { node_id, .. }
            | Self::TakeDown { node_id } => node_id,
        }
    }
}

/// Why a request did nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PublishRefusal {
    /// The account lacks the permission the request needs.
    Permission,
    /// This node cannot have a published page (yet).
    NotThisNode,
    /// The content breaks a rule; the reason names it.
    Invalid,
    /// The draft changed since the author opened it, or since the publisher read it.
    Changed,
    /// There is no such draft or release.
    NotFound,
    /// The server has no address for published pages.
    NotSetUp,
    /// The server that shows pages did not finish the request; it can be sent again.
    Unavailable,
    /// The server failed while answering. Logged on the server.
    Internal,
}

/// Every request is answered with one of these, to the caller alone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PublishingResponse {
    State(Box<PublishingState>),
    Refused {
        node_id: String,
        refusal: PublishRefusal,
        reason: String,
    },
}

impl PublishLimits {
    /// The limits this build enforces: the constants, as data.
    pub fn current() -> Self {
        let count = |n: usize| u32::try_from(n).expect("a publishing limit fits in u32");
        Self {
            max_bytes: count(MAX_PUBLISH_BYTES),
            max_title_chars: count(MAX_PUBLISH_TITLE_CHARS),
            max_description_chars: count(MAX_PUBLISH_DESCRIPTION_CHARS),
            max_releases: count(MAX_KEPT_RELEASES),
        }
    }
}
