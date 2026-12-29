//! Real agents for the VPN end-to-end tests, each on its own store and driven as a page drives
//! it: a plain sign-up, then `GetVpnSettings`.
#![allow(dead_code)]

use super::PASSWORD;
use citadel_internal_service_connector::connector::{
    InternalServiceConnector, WrappedSink, WrappedStream,
};
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_test_common as agents;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse, VpnView};
use citadel_sdk::prelude::*;
use futures::StreamExt;
use std::error::Error;
use std::net::SocketAddr;
use std::time::Duration;
use uuid::Uuid;

/// A window on an agent, signed in as `cid`.
pub(crate) struct Page {
    sink: WrappedSink<TcpIOInterface>,
    stream: WrappedStream<TcpIOInterface>,
    pub(crate) cid: u64,
}

/// `username` signed up on `server` from a window on `agent`, with the request a page sends.
pub(crate) async fn sign_up(
    agent: SocketAddr,
    server: SocketAddr,
    username: &str,
) -> Result<Page, Box<dyn Error>> {
    let request = InternalServiceRequest::Register {
        request_id: Uuid::new_v4(),
        server_addr: server.to_string(),
        full_name: username.to_string(),
        username: username.to_string(),
        proposed_password: SecBuffer::from(PASSWORD.as_bytes().to_vec()),
        connect_after_register: true,
        session_security_settings: default_session_security_settings(),
        server_password: None,
        admission_token: None,
        resume_lifetime_s: None,
    };
    signed_in(agent, request).await
}

/// `username` signed in again from a new window, as a page does with a typed password.
pub(crate) async fn sign_in(
    agent: SocketAddr,
    server: SocketAddr,
    username: &str,
) -> Result<Page, Box<dyn Error>> {
    let request = InternalServiceRequest::Connect {
        request_id: Uuid::new_v4(),
        username: username.to_string(),
        server_address: server.to_string(),
        password: Some(SecBuffer::from(PASSWORD.as_bytes().to_vec())),
        security_key: false,
        recovery_phrase: None,
        connect_mode: ConnectMode::Standard { force_login: false },
        udp_mode: Default::default(),
        keep_alive_timeout: None,
        session_security_settings: default_session_security_settings(),
        server_password: None,
        admission_token: None,
        resume_lifetime_s: None,
    };
    signed_in(agent, request).await
}

/// The window `request` signs in, a refusal being the error.
async fn signed_in(
    agent: SocketAddr,
    request: InternalServiceRequest,
) -> Result<Page, Box<dyn Error>> {
    let (sink, stream) = InternalServiceConnector::connect(agent).await?.split();
    let mut page = Page {
        sink,
        stream,
        cid: 0,
    };
    agents::send(&mut page.sink, request).await?;
    page.cid = page
        .answer(|response| match response {
            InternalServiceResponse::ConnectSuccess(success) => Some(Ok(success.cid)),
            // The agent held the session already, and gave it to this window too.
            InternalServiceResponse::SessionAlreadyActive(live) => Some(Ok(live.cid)),
            refused @ (InternalServiceResponse::RegisterFailure(_)
            | InternalServiceResponse::ConnectFailure(_)) => Some(Err(format!("{refused:?}"))),
            _ => None,
        })
        .await??;
    Ok(page)
}

impl Page {
    async fn answer<A>(
        &mut self,
        accept: impl Fn(InternalServiceResponse) -> Option<A>,
    ) -> Result<A, Box<dyn Error>> {
        tokio::time::timeout(super::WITHIN, async {
            while let Some(response) = self.stream.next().await {
                if let Some(found) = accept(response) {
                    return Ok(found);
                }
            }
            Err("the agent closed the window".into())
        })
        .await?
    }

    pub(crate) async fn sign_out(mut self) -> Result<(), Box<dyn Error>> {
        let request_id = Uuid::new_v4();
        let cid = self.cid;
        let request = InternalServiceRequest::Disconnect { request_id, cid };
        agents::send(&mut self.sink, request).await?;
        self.answer(|response| (response.request_id() == Some(&request_id)).then_some(()))
            .await
    }

    /// The account's VPN page as the agent answers it now.
    pub(crate) async fn vpn(&mut self) -> Result<VpnView, Box<dyn Error>> {
        let request = InternalServiceRequest::GetVpnSettings {
            request_id: Uuid::new_v4(),
            cid: self.cid,
        };
        agents::send(&mut self.sink, request).await?;
        self.answer(|response| match response {
            InternalServiceResponse::VpnSettings(view) => Some(view),
            _ => None,
        })
        .await
    }

    /// The servers the page is offered, once there are any; none if none come `within`.
    pub(crate) async fn offered(&mut self, within: Duration) -> Result<Vec<u64>, Box<dyn Error>> {
        let until = tokio::time::Instant::now() + within;
        loop {
            let offered: Vec<u64> = self.vpn().await?.offered.iter().map(|o| o.cid).collect();
            if !offered.is_empty() || tokio::time::Instant::now() >= until {
                return Ok(offered);
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }
}
