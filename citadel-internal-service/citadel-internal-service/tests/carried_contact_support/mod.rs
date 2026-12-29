//! Two members of one server whose link resumes by proof, with graces short enough to wait out:
//! `a` reaches the server through a `Proxy`, and both agents supervise their links as the
//! shipped agent does.

mod agent;

use crate::agent_process::AgentProcess;
use crate::reconnect::Proxy;
use crate::support::{expect, open, register, sign_in_after_restart, temp_store, username, Stream};
use crate::{common, supervised};
pub use agent::Heals;
use agent::{agent, agent_process, links};
use citadel_internal_service_connector::connector::WrappedSink;
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prefabs::server::empty::EmptyKernel;
use citadel_sdk::prelude::*;
use futures::StreamExt;
use std::error::Error;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;
use tokio::time::Instant;
use uuid::Uuid;

pub type Window = (WrappedSink<TcpIOInterface>, Stream);

/// How long the server keeps a lost session before it tells its peers.
pub const SERVER_KEEPS: Duration = Duration::from_secs(2);

/// How long `a`'s agent keeps a link of a session it lost.
const A_HOLDS: Duration = Duration::from_secs(120);

/// Which resumes of a parked link the server routes.
#[derive(Clone, Copy, Debug)]
pub enum Routes {
    /// Every one, as a server without the setting does.
    Every,
    /// Only one it told the contact's session to hold.
    Vouched,
}

pub struct Pair {
    pub proxy: Proxy,
    agent_a: Option<AgentProcess>,
    store_a: PathBuf,
    name_a: String,
    pub server: SocketAddr,
    pub a: Window,
    pub b: Window,
    pub cid_a: u64,
    pub cid_b: u64,
    pub name_b: String,
}

/// `a` and `b` registered to each other, their link up and settled.
pub async fn pair(
    routes: Routes,
    b_holds: Duration,
    a_heals: Heals,
) -> Result<Pair, Box<dyn Error>> {
    common::setup_log();
    let kernel = EmptyKernel::<StackedRatchet>::default();
    let (server, server_addr) = common::server_test_node_skip_cert_verification(kernel, |b| {
        let mut misc = common::pq::pq_server_misc();
        if let Routes::Vouched = routes {
            misc.held_resumes =
                citadel_sdk::test_common::localhost_server_misc_settings().held_resumes;
        }
        let _ = b
            .with_server_misc_settings(misc)
            .with_link_manager(links(SERVER_KEEPS, Heals::AsShipped));
    });
    drop(tokio::spawn(server));
    let proxy = Proxy::start(server_addr).await?;
    let store_a = temp_store();
    let (agent_a, process_a) = agent_process(store_a.clone(), A_HOLDS, a_heals).await?;
    let (agent_b, _node) = agent(temp_store(), b_holds, Heals::AsShipped).await?;
    let (mut a, mut b) = (open(agent_a).await?, open(agent_b).await?);
    let (name_a, name_b) = (username(), username());
    let cid_a = register(&mut a.0, &mut a.1, &proxy.addr.to_string(), &name_a).await??;
    let cid_b = register(&mut b.0, &mut b.1, &server_addr.to_string(), &name_b).await??;
    supervised::peer_register(&mut a, cid_a, &mut b, cid_b).await?;
    dials(&mut a, cid_a, cid_b).await?;
    // Long enough for a new link to reach its direct path and agree how it resumes.
    tokio::time::sleep(Duration::from_secs(8)).await;
    Ok(Pair {
        proxy,
        agent_a: Some(process_a),
        store_a,
        name_a,
        server: server_addr,
        a,
        b,
        cid_a,
        cid_b,
        name_b,
    })
}

/// `a` dials `b` until their link is up, with datagrams, as the page does.
async fn dials(a: &mut Window, cid: u64, peer_cid: u64) -> Result<(), Box<dyn Error>> {
    for _ in 0..10 {
        common::send(&mut a.0, supervised::call::dial(cid, peer_cid)).await?;
        let up = expect(&mut a.1, |response| match response {
            InternalServiceResponse::PeerConnectSuccess(s) if s.peer_cid == peer_cid => Some(true),
            InternalServiceResponse::PeerConnectFailure(_) => Some(false),
            _ => None,
        })
        .await?;
        if up {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    Err("the link came up".into())
}

fn went(response: &InternalServiceResponse, peer_cid: u64) -> bool {
    matches!(response, InternalServiceResponse::DisconnectNotification(n) if n.peer_cid == Some(peer_cid))
}

/// Whether `window` is told, within `within`, that `peer_cid` went.
async fn told_went(window: &mut Stream, peer_cid: u64, within: Duration) -> bool {
    let until = Instant::now() + within;
    while let Ok(Some(response)) = tokio::time::timeout_at(until, window.next()).await {
        if went(&response, peer_cid) {
            return true;
        }
    }
    false
}

impl Pair {
    /// `a` dials `b` until their link is up.
    pub async fn a_dials_b(&mut self) -> Result<(), Box<dyn Error>> {
        dials(&mut self.a, self.cid_a, self.cid_b).await
    }

    /// `a`'s agent ends and starts again on its store, and `a` signs in.
    pub async fn a_s_agent_restarts(&mut self) -> Result<(), Box<dyn Error>> {
        let agent = self.agent_a.take().ok_or("`a` has an agent")?;
        agent.exit().await?;
        let started = agent_process(self.store_a.clone(), A_HOLDS, Heals::AsShipped);
        let (bind, process) = started.await?;
        self.agent_a = Some(process);
        self.a = open(bind).await?;
        let (sink, stream) = &mut self.a;
        let server = self.proxy.addr.to_string();
        let cid = sign_in_after_restart(sink, stream, &server, &self.name_a).await?;
        assert_eq!(cid, self.cid_a, "the same account");
        Ok(())
    }

    /// `a` cannot reach its server for longer than the server keeps its session, then signs in
    /// again. Whether `a`'s window was told meanwhile that `b` went.
    pub async fn a_loses_its_server(&mut self) -> Result<bool, Box<dyn Error>> {
        self.proxy.refuse(true);
        self.proxy.sever();
        tokio::time::sleep(SERVER_KEEPS * 4).await;
        self.proxy.refuse(false);
        let (cid_a, cid_b) = (self.cid_a, self.cid_b);
        let mut told = false;
        expect(&mut self.a.1, |response| {
            told |= went(&response, cid_b);
            matches!(response, InternalServiceResponse::ServerReconnected(back) if back.cid == cid_a)
                .then_some(())
        })
        .await
        .map_err(|err| format!("`a` never signed in again: {err}"))?;
        Ok(told)
    }

    /// `a` sends `text` to `b` until a send is taken, at most `within`, and `b` receives it.
    /// Whether `a`'s window was told meanwhile that `b` went.
    pub async fn a_reaches_b(
        &mut self,
        text: &'static [u8],
        within: Duration,
    ) -> Result<bool, Box<dyn Error>> {
        let (cid_a, cid_b) = (self.cid_a, self.cid_b);
        let until = Instant::now() + within;
        let (mut told, mut refusals) = (false, Vec::new());
        loop {
            let request_id = Uuid::new_v4();
            let message = InternalServiceRequest::Message {
                request_id,
                message: text.to_vec(),
                cid: cid_a,
                peer_cid: Some(cid_b),
                security_level: SecurityLevel::Standard,
            };
            common::send(&mut self.a.0, message).await?;
            let sent = expect(&mut self.a.1, |response| {
                told |= went(&response, cid_b);
                match response {
                    InternalServiceResponse::MessageSendSuccess(s)
                        if s.request_id == Some(request_id) =>
                    {
                        Some(Ok(()))
                    }
                    InternalServiceResponse::MessageSendFailure(f)
                        if f.request_id == Some(request_id) =>
                    {
                        Some(Err(f.message))
                    }
                    _ => None,
                }
            })
            .await?;
            match sent {
                Ok(()) => break,
                Err(why) if Instant::now() > until => {
                    refusals.push(why);
                    return Err(format!(
                        "`a` could not send to `b` within {within:?} of signing in again: {refusals:?}"
                    )
                    .into());
                }
                Err(why) => refusals.push(why),
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
        expect(&mut self.b.1, |response| {
            matches!(&response, InternalServiceResponse::MessageNotification(n) if n.message.as_slice() == text)
                .then_some(())
        })
        .await
        .map_err(|err| format!("what `a` sent never reached `b`: {err}"))?;
        Ok(told)
    }

    /// `b`'s window asks once for a dial of `a`; the answer is not awaited.
    pub async fn b_asks_for_a_dial_of_a(&mut self) -> Result<(), Box<dyn Error>> {
        let dial = supervised::peer_connect(self.cid_b, self.cid_a);
        common::send(&mut self.b.0, dial).await
    }

    /// Whether `a`'s window is told, within `within`, that `b` went.
    pub async fn a_is_told_b_went(&mut self, within: Duration) -> bool {
        told_went(&mut self.a.1, self.cid_b, within).await
    }

    /// Whether `b`'s window is told, within `within`, that `a` went.
    pub async fn b_is_told_a_went(&mut self, within: Duration) -> bool {
        told_went(&mut self.b.1, self.cid_a, within).await
    }
}
