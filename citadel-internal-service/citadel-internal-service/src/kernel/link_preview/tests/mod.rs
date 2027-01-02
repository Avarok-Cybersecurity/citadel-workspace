//! Previews end to end over the host-egress fakes: a resolver that answers what the test says
//! and a connector that records every attempt and opens nothing. No test here touches the
//! network.

mod pages;
mod pictures;
mod reach;

use super::fetch::LinkPreviews;
use super::PreviewLinks;
use crate::kernel::apps::net::ports::NetPorts;
use crate::kernel::apps::net::tests::fakes::{
    FakeAttached, FakeClock, FakeConnector, FakeResolver, Reply,
};
use crate::kernel::apps::net::AppNetConfig;
use citadel_internal_service_types::{LinkPreview, LinkPreviewRefusal};
use std::sync::Arc;

const CID: u64 = 7;
const PUBLIC: &str = "93.184.216.34";
const PAGE_ORIGIN: &str = "acme.work.avarok.net";

struct World {
    previews: LinkPreviews,
    resolver: Arc<FakeResolver>,
    connector: Arc<FakeConnector>,
}

fn world() -> World {
    let resolver = Arc::new(FakeResolver::default());
    let connector = Arc::new(FakeConnector::default());
    let ports = NetPorts {
        resolver: Box::new(resolver.clone()),
        connector: Box::new(connector.clone()),
        clock: Box::new(Arc::new(FakeClock::default())),
        attached: Box::new(Arc::new(FakeAttached::default())),
    };
    let config = AppNetConfig {
        page_origin_hosts: vec![PAGE_ORIGIN.to_string()],
        agent_port: 8443,
    };
    World {
        previews: LinkPreviews::new(&config, ports).expect("configured"),
        resolver,
        connector,
    }
}

impl World {
    /// `host` resolves to a public address.
    fn site(self, host: &str) -> Self {
        self.resolver.answer(host, &[PUBLIC]);
        self
    }
    fn replies(self, reply: Reply) -> Self {
        self.connector.reply(reply);
        self
    }
    async fn preview(&self, url: &str) -> Result<LinkPreview, LinkPreviewRefusal> {
        self.previews.preview(CID, url).await
    }
    /// What was connected to, in order.
    fn asked(&self) -> Vec<String> {
        self.connector
            .attempts()
            .into_iter()
            .map(|a| a.url)
            .collect()
    }
}

fn reply(content_type: &str, body: &[u8]) -> Reply {
    Reply {
        status: 200,
        headers: vec![("content-type".into(), content_type.into())],
        chunks: vec![body.to_vec()],
    }
}

fn html(body: &str) -> Reply {
    reply("text/html; charset=utf-8", body.as_bytes())
}

/// A page with nothing but a title.
fn titled(title: &str) -> Reply {
    html(&format!("<head><title>{title}</title></head>"))
}
