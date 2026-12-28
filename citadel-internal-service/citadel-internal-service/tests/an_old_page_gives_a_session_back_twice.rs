//! A page from before an agent update stays open: the agent gives it no copy, and it goes on
//! giving the agent the copy it has. Every restart of the agent takes the session from it again.

use crate::a_restarted_agent_is_given_its_sessions_back::{
    come_back, follows, gives_back, signed_in, start, DAY,
};
use crate::agent_process::AgentProcess;
use crate::handover::following::{leads, Browser};
use crate::handover::shows::{asks, shows};
use crate::handover::Done;
use crate::restart::{listener, Host, Running};
use crate::support::temp_store;
use citadel_internal_service_test_common as common;
use common::pq::{username, PASSWORD};
use common::pq_accounts::password_offer;
use common::pq_window::{Offer, Window};
use std::collections::BTreeSet;
use std::error::Error;
use std::net::SocketAddr;
use std::path::PathBuf;

/// One account signed in on an agent, and a browser that has its session from the last copy.
pub(crate) struct OldPage<const OWNER_CHECKED: bool = false> {
    pub name: String,
    pub cid: u64,
    pub server: SocketAddr,
    pub agent: SocketAddr,
    pub store: PathBuf,
    pub browser: Browser,
    pub page: Window,
    pub process: AgentProcess,
    _server: Running,
    _host: Host,
}

pub(crate) fn offer() -> Offer {
    Offer {
        resume_lifetime_s: Some(3_600),
        ..password_offer()
    }
}

impl<const OWNER_CHECKED: bool> OldPage<OWNER_CHECKED> {
    /// `through` is the address the agent has the server under.
    pub async fn open<F, Fut>(through: F) -> Result<Self, Box<dyn Error>>
    where
        F: FnOnce(SocketAddr) -> Fut,
        Fut: std::future::Future<Output = Result<SocketAddr, Box<dyn Error>>>,
    {
        common::setup_log();
        let mut host = Host::new();
        host.resume = Some(DAY);
        let (running, server) = host.start(listener()?);
        let server = through(server).await?;
        let (store, browser) = (temp_store(), Browser::new().await?);
        let (agent, process) = start::<OWNER_CHECKED>(&store).await?;
        let mut page = Window::open(agent).await?;
        let name = username("old");
        page.register(server, &name, PASSWORD).await??;
        let cid = page.sign_in(server, &name, &offer()).await??;
        let _writes = asks(&mut page, leads()).await?;
        follows(&mut page, &browser, &BTreeSet::from([cid])).await?;
        Ok(Self {
            name,
            cid,
            server,
            agent,
            store,
            browser,
            page,
            process,
            _server: running,
            _host: host,
        })
    }

    /// The agent restarts. The page connects again and shows what it has a copy of; it is lent
    /// no other.
    pub async fn restarts(self) -> Result<Self, Box<dyn Error>> {
        drop(self.page);
        self.process.exit().await?;
        let (agent, process) = start::<OWNER_CHECKED>(&self.store).await?;
        let mut page = Window::open(agent).await?;
        assert_eq!(signed_in(&mut page).await?, BTreeSet::new());
        let _shown = shows(&mut page, &self.browser).await?;
        Ok(Self {
            agent,
            page,
            process,
            ..self
        })
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn it_comes_back_after_each_restart() -> Done {
    let mut old = OldPage::<false>::open(|server| async move { Ok(server) }).await?;
    let cids = BTreeSet::from([old.cid]);
    for _ in 0..3 {
        old = old.restarts().await?;
        gives_back(&mut old.page, &old.browser).await?;
        come_back(&mut old.page, &cids).await?;
        // The page is loaded again: the agent holds the session, and has nothing to take.
        gives_back(&mut old.page, &old.browser).await?;
        assert_eq!(signed_in(&mut old.page).await?, cids);
    }
    Ok(())
}
