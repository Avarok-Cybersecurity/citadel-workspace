//! The unattended account's requests, each answered by the handler a window's would be: the
//! server's accounts, its forwarding choice, and reaching the exit (signing in: `account`).

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, ListAllPeersResponse, PeerConnectFailure,
    PeerRegisterFailure, VolunteerSettingsInfo,
};
use citadel_sdk::prelude::{Ratchet, SessionSecuritySettings};
use std::future::Future;
use std::time::Duration;
use uuid::Uuid;

use super::choices::with_vpn_relay;
use super::route::Route;
use crate::kernel::requests::peer::dial::ALREADY_CONNECTED;

/// How long one request may wait for its answer: signing in and connecting a peer each take a
/// key exchange, over a server that may be far away.
const ANSWER_WITHIN: Duration = Duration::from_secs(60);
/// How long the exit is tried for, and how often: both ends start together, and the exit may
/// sign in after the client.
const REACH_FOR: Duration = Duration::from_secs(600);
const REACH_EVERY: Duration = Duration::from_secs(10);
/// How often it is looked whether the exit connected while it is dialled.
const LOOK_EVERY: Duration = Duration::from_millis(500);

pub(super) async fn ask<T: IOInterface + Sync, R: Ratchet>(
    route: &mut Route<T, R>,
    request: InternalServiceRequest,
    what: &str,
) -> Result<InternalServiceResponse, String> {
    route
        .ask(request, ANSWER_WITHIN)
        .await
        .ok_or_else(|| format!("{what}: no answer within {ANSWER_WITHIN:?}"))
}

/// Every account on the server, by cid, with its username where it has one.
pub(super) async fn everyone<T: IOInterface + Sync, R: Ratchet>(
    route: &mut Route<T, R>,
    me: u64,
) -> Result<Vec<(u64, String)>, String> {
    let request = InternalServiceRequest::ListAllPeers {
        request_id: Uuid::new_v4(),
        cid: me,
    };
    match ask(route, request, "listing the server's accounts").await? {
        InternalServiceResponse::ListAllPeersResponse(ListAllPeersResponse {
            peer_information,
            ..
        }) => Ok(peer_information
            .into_iter()
            .filter_map(|(cid, info)| Some((cid, info.username?)))
            .collect()),
        other => Err(format!("listing the server's accounts failed: {other:?}")),
    }
}

/// The account named `username`.
pub(super) fn cid_of(everyone: &[(u64, String)], username: &str) -> Option<u64> {
    everyone
        .iter()
        .find(|(_, name)| name == username)
        .map(|(cid, _)| *cid)
}

/// The account's volunteer choice, with VPN forwarding `on`.
pub(super) async fn forward_vpn<T: IOInterface + Sync, R: Ratchet>(
    route: &mut Route<T, R>,
    me: u64,
    on: bool,
) -> Result<(), String> {
    let get = InternalServiceRequest::GetVolunteerSettings {
        request_id: Uuid::new_v4(),
        cid: me,
    };
    let stored = match ask(route, get, "reading the volunteer choice").await? {
        InternalServiceResponse::VolunteerSettings(VolunteerSettingsInfo { settings, .. }) => {
            settings
        }
        other => return Err(format!("reading the volunteer choice failed: {other:?}")),
    };
    let set = InternalServiceRequest::SetVolunteerSettings {
        request_id: Uuid::new_v4(),
        cid: me,
        settings: with_vpn_relay(stored, on),
    };
    match ask(route, set, "saving the volunteer choice").await? {
        InternalServiceResponse::VolunteerSettings(_) => Ok(()),
        other => Err(format!("saving the volunteer choice failed: {other:?}")),
    }
}

/// Registered to `exit` (already being so is fine) and connected to it with UDP, trying every
/// `REACH_EVERY` until `REACH_FOR` has passed.
pub(super) async fn reach<T: IOInterface + Sync, R: Ratchet>(
    route: &mut Route<T, R>,
    me: u64,
    exit: u64,
    settings: SessionSecuritySettings,
) -> Result<(), String> {
    let deadline = tokio::time::Instant::now() + REACH_FOR;
    loop {
        let why = match attempt(route, me, exit, settings).await {
            Ok(()) => return Ok(()),
            Err(why) => why,
        };
        if tokio::time::Instant::now() + REACH_EVERY > deadline {
            return Err(format!("the exit {exit} was not reached: {why}"));
        }
        log::warn!(target: "citadel", "[VPN] unattended: the exit {exit} was not reached ({why}); again in {REACH_EVERY:?}");
        tokio::time::sleep(REACH_EVERY).await;
    }
}

async fn attempt<T: IOInterface + Sync, R: Ratchet>(
    route: &mut Route<T, R>,
    me: u64,
    exit: u64,
    settings: SessionSecuritySettings,
) -> Result<(), String> {
    let register = InternalServiceRequest::PeerRegister {
        request_id: Uuid::new_v4(),
        cid: me,
        peer_cid: exit,
        session_security_settings: settings,
        connect_after_register: false,
        peer_session_password: None,
    };
    match ask(route, register, "registering to the exit").await? {
        InternalServiceResponse::PeerRegisterSuccess(_) => {}
        // The handler's own wording for a peer this account is registered to (peer/register.rs).
        InternalServiceResponse::PeerRegisterFailure(PeerRegisterFailure { message, .. })
            if message.contains("already registered") => {}
        other => return Err(format!("registering was refused: {other:?}")),
    }
    let agent = route.agent();
    let connect = super::answer::connect(me, exit, settings);
    let dialled = ask(route, connect, "connecting to the exit");
    joined(dialled, || {
        let sessions = agent.server_connection_map.read();
        let session = sessions.get(&me);
        session.is_some_and(|conn| conn.peers.contains_key(&exit))
    })
    .await
}

/// Done once `dialled` succeeds or the link is `listed`, whoever made it: of two nodes that dial
/// each other at once, one's dial makes the link and the other's is never answered.
async fn joined(
    dialled: impl Future<Output = Result<InternalServiceResponse, String>>,
    listed: impl Fn() -> bool,
) -> Result<(), String> {
    let made_by_the_exit = async {
        loop {
            tokio::time::sleep(LOOK_EVERY).await;
            if listed() {
                return;
            }
        }
    };
    tokio::select! {
        answer = dialled => match answer? {
            InternalServiceResponse::PeerConnectSuccess(_) => Ok(()),
            InternalServiceResponse::PeerConnectFailure(PeerConnectFailure { message, .. })
                if message.starts_with(ALREADY_CONNECTED) => Ok(()),
            other => Err(format!("connecting was refused: {other:?}")),
        },
        () = made_by_the_exit => Ok(()),
    }
}

#[cfg(test)]
#[path = "peers_tests.rs"]
mod tests;
