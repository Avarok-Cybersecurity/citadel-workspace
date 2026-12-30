//! Anything a workspace can put at a public address.
//!
//! A [`Deployment`] says what its author edits, what is made of it, and how it goes up and comes
//! down. Checking and building are pure; [`DeployIo`] is the one door to the outside, so a kernel
//! with no such door (a self-hosted server) can still check and build. Serving is not here: what is
//! put at an address ([`Placement`]) already names the answer to every address it has, and the
//! server that shows it only looks them up.

pub mod static_page;
#[cfg(test)]
mod static_page_tests;

use citadel_workspace_types::public_path::PublicPath;
use citadel_workspace_types::publishing::PublishAddresses;
use serde::Serialize;
use std::sync::Arc;

/// What kind of thing is at an address.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum DeployKind {
    StaticPage,
}

/// Why a source cannot go up, in words for its author.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Invalid(pub String);

/// The outside could not be asked, or failed. The detail is the host's to log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeployUnavailable(pub String);

/// A source that passed [`Deployment::check`]; nothing else can be built.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Checked<S>(S);

impl<S> Checked<S> {
    pub fn get(&self) -> &S {
        &self.0
    }

    pub fn into_inner(self) -> S {
        self.0
    }
}

/// One file of a placement, with the media type it is answered as.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PlacedFile {
    pub media_type: &'static str,
    pub text: String,
}

/// An address and the file it answers with (its place in [`Placement::files`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PlacedAnswer {
    pub address: String,
    pub file: usize,
}

/// Everything put at a mount: replaces whatever was there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Placement {
    pub kind: DeployKind,
    pub release_id: String,
    pub title: String,
    pub description: String,
    pub files: Vec<PlacedFile>,
    pub answers: Vec<PlacedAnswer>,
}

/// The outside, as the host reaches it: this workspace's own public addresses and nothing else.
#[async_trait::async_trait]
pub trait DeployIo: Send + Sync {
    /// The addresses `path` has, or `None` when this host has nowhere to publish to.
    fn addresses(&self, path: &PublicPath) -> Result<Option<PublishAddresses>, DeployUnavailable>;
    /// Puts `placement` at `path` in one step.
    async fn place(
        &self,
        path: &PublicPath,
        placement: &Placement,
    ) -> Result<(), DeployUnavailable>;
    /// The release at `path` now.
    async fn placed(&self, path: &PublicPath) -> Result<Option<String>, DeployUnavailable>;
    /// Removes whatever is at `path`; nothing there is not an error.
    async fn remove(&self, path: &PublicPath) -> Result<(), DeployUnavailable>;
}

/// The capability as the kernel holds it: absent unless the host passed one.
pub type DeployIoHandle = Option<Arc<dyn DeployIo>>;

#[async_trait::async_trait]
pub trait Deployment {
    /// What an author edits.
    type Source;
    /// What is made of it: immutable, named by its hash.
    type Release: Send + Sync;
    const KIND: DeployKind;

    /// Whether `source` may stand at `path`, and its one canonical form.
    fn check(source: Self::Source, path: &PublicPath) -> Result<Checked<Self::Source>, Invalid>;
    fn build(source: Checked<Self::Source>, by: &str, at: u64) -> Self::Release;
    fn placement(release: &Self::Release, path: &PublicPath) -> Placement;

    async fn setup(
        release: &Self::Release,
        path: &PublicPath,
        io: &dyn DeployIo,
    ) -> Result<(), DeployUnavailable> {
        io.place(path, &Self::placement(release, path)).await
    }

    async fn teardown(path: &PublicPath, io: &dyn DeployIo) -> Result<(), DeployUnavailable> {
        io.remove(path).await
    }
}
