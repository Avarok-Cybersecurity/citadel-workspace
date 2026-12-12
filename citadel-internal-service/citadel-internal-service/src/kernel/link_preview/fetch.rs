//! One preview, whole: the page, then its picture, inside one budget of time.

use super::hops::{Reach, Refused};
use super::text::{line, request_url};
use super::{body, head, picture, PreviewLinks};
use crate::kernel::apps::net::ports::{NetPorts, Upstream};
use crate::kernel::apps::net::rate::RateLimiter;
use crate::kernel::apps::net::AppNetConfig;
use crate::rt::time::{timeout_at, Instant};
use async_trait::async_trait;
use citadel_app_net_policy::Deployment;
use citadel_internal_service_types::{LinkPreview, LinkPreviewImage, LinkPreviewRefusal};
use std::time::Duration;
use tokio::sync::Semaphore;

/// For the whole preview: redirects, page, picture and encoding.
const BUDGET: Duration = Duration::from_secs(8);
/// How many this agent makes at once, for every account it hosts.
const AT_ONCE: usize = 4;
/// Where an account's previews are counted, beside no app's.
const RATE_KEY: &str = "link-preview";

const PAGE: &str = "text/html,application/xhtml+xml,image/jpeg,image/png,image/webp,image/gif";
const PICTURE: &str = "image/jpeg,image/png,image/webp,image/gif";

pub(crate) struct LinkPreviews {
    reach: Reach,
    rate: RateLimiter,
    running: Semaphore,
}

/// What a document says it is.
enum Kind {
    Page,
    Picture,
}

fn kind(upstream: &Upstream) -> Result<Kind, Refused> {
    let said = upstream.head.header("content-type").ok_or(Refused)?;
    let essence = said.split(';').next().unwrap_or_default().trim();
    match essence.to_ascii_lowercase().as_str() {
        "text/html" | "application/xhtml+xml" => Ok(Kind::Page),
        "image/jpeg" | "image/jpg" | "image/png" | "image/webp" | "image/gif" => Ok(Kind::Picture),
        _ => Err(Refused),
    }
}

impl LinkPreviews {
    /// `None` without a page origin, as host egress is: this agent does not know which
    /// origin is its own, so it cannot refuse it.
    pub(crate) fn new(config: &AppNetConfig, ports: NetPorts) -> Option<Self> {
        if config.page_origin_hosts.is_empty() {
            return None;
        }
        let deployments = config
            .page_origin_hosts
            .iter()
            .map(|host| Deployment {
                page_origin_host: host.to_ascii_lowercase(),
            })
            .collect();
        Some(Self {
            reach: Reach {
                deployments,
                agent_port: config.agent_port,
                ports,
            },
            rate: RateLimiter::default(),
            running: Semaphore::new(AT_ONCE),
        })
    }

    async fn read(&self, url: &str, deadline: Instant) -> Result<LinkPreview, Refused> {
        let mut preview = LinkPreview {
            url: url.to_string(),
            title: None,
            site_name: None,
            image: None,
        };
        let page = timeout_at(deadline, async {
            let mut found = self.reach.open(url, PAGE).await?;
            match kind(&found.upstream)? {
                // A link to a picture is a card of that picture.
                Kind::Picture => {
                    preview.image = Some(shrunk(&mut found.upstream).await?);
                    Ok(None)
                }
                Kind::Page => {
                    let read = body::page(found.upstream.body.as_mut()).await?;
                    Ok(Some((
                        head::read(&String::from_utf8_lossy(&read)),
                        found.at,
                    )))
                }
            }
        })
        .await
        .map_err(|_| Refused)??;
        if let Some((said, at)) = page {
            let shown = |text: Option<String>, most| text.and_then(|t| line(&t, most));
            preview.title = shown(said.title, LinkPreview::MAX_TITLE_CHARS);
            preview.site_name = shown(said.site_name, LinkPreview::MAX_SITE_NAME_CHARS);
            if let Some(reference) = said.image {
                // A picture that cannot be had leaves the card without one.
                preview.image = timeout_at(deadline, self.picture(&request_url(&at, &reference)))
                    .await
                    .ok()
                    .and_then(Result::ok);
            }
        }
        // A site's name alone says no more than the domain the card already shows.
        (preview.title.is_some() || preview.image.is_some())
            .then_some(preview)
            .ok_or(Refused)
    }

    async fn picture(&self, url: &str) -> Result<LinkPreviewImage, Refused> {
        let mut found = self.reach.open(url, PICTURE).await?;
        match kind(&found.upstream)? {
            Kind::Picture => shrunk(&mut found.upstream).await,
            Kind::Page => Err(Refused),
        }
    }
}

/// Decoding is work, not waiting: off the kernel's own threads.
async fn shrunk(upstream: &mut Upstream) -> Result<LinkPreviewImage, Refused> {
    let bytes = body::picture(upstream.body.as_mut()).await?;
    crate::rt::spawn_blocking(move || picture::small(&bytes))
        .await
        .map_err(|_| Refused)?
}

#[async_trait]
impl PreviewLinks for LinkPreviews {
    async fn preview(&self, cid: u64, url: &str) -> Result<LinkPreview, LinkPreviewRefusal> {
        let _running = self
            .running
            .try_acquire()
            .map_err(|_| LinkPreviewRefusal::Busy)?;
        let now = self.reach.ports.clock.now_ms();
        if !self.rate.admit(cid, RATE_KEY, now) {
            return Err(LinkPreviewRefusal::Busy);
        }
        if url.len() > LinkPreview::MAX_URL_BYTES {
            return Err(LinkPreviewRefusal::NoPreview);
        }
        self.read(url, Instant::now() + BUDGET)
            .await
            .map_err(|_| LinkPreviewRefusal::NoPreview)
    }
}
